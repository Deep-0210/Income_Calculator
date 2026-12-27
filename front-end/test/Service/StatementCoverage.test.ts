// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import type { PositionedText } from '../../src/Components/Types/StatementImport';
import { CurrencyCode, toMinorUnits } from '../../src/Utils/currency';
import { prepareStatement } from '../../src/Service/StatementParsers';
import { parseGenericStatement } from '../../src/Service/StatementParsers/GenericStatement';
import type { ColumnMapping } from '../../src/Service/StatementParsers/GenericStatementLayout';
import { money } from '../../src/Service/StatementParsers/StatementText';
import { originalPagePosition } from '../../src/Service/StatementPageGeometry';
import { automaticImportProblem } from '../../src/Service/StatementReview';

interface CoverageEntry {
    fixture: string;
    bankFormat: string;
    extractionMode: 'native' | 'ocr' | 'mixed' | 'marked-table' | 'manual-recovery';
    protected?: boolean;
    currency: CurrencyCode;
    dateFormat: string;
    amountFormat: string;
    expectedRows: number;
    pageToRowCount: Record<string, number>;
    expectedCreditMinor: string;
    expectedDebitMinor: string;
    expectedNetMinor: string;
    reconciled: boolean;
    requiresColumnMapping: boolean;
    manualMapping?: ColumnMapping;
    exactRows?: { sourceRowId: string; amountDate: string; description: string; amountType: string; amountMinor: number; balanceMinor?: number }[];
}

let pdf: typeof import('pdfjs-dist');
const fixtureUrl = (name: string) => new URL(`../fixtures/${name}`, import.meta.url);
const textPages = (pages: PositionedText[][]) => pages.map((_page, index) => ({ page: index + 1, status: 'read' as const }));

beforeAll(async () => {
    const legacyBuild = 'pdfjs-dist/legacy/build/pdf.mjs';
    pdf = await import(/* @vite-ignore */ legacyBuild);
});

async function loadFixturePages(name: string, password?: string) {
    const data = new Uint8Array(await readFile(fixtureUrl(name)));
    const task = pdf.getDocument({ data, password, useWasm: false, useSystemFonts: false, verbosity: pdf.VerbosityLevel.ERRORS });
    try {
        const doc = await task.promise;
        const pages: PositionedText[][] = [];
        const widths: number[] = [];
        for (let number = 1; number <= doc.numPages; number++) {
            const page = await doc.getPage(number);
            widths.push(page.getViewport({ scale: 1 }).width);
            const content = await page.getTextContent();
            pages.push(content.items.flatMap(item => {
                if (!('str' in item)) return [];
                const x = item.transform[4];
                const y = item.transform[5];
                return [{
                    page: number,
                    text: item.str,
                    x,
                    y,
                    width: item.width,
                    height: item.height,
                    position: originalPagePosition(page, x + item.width / 2, y + item.height / 3),
                }];
            }));
        }
        return { pages, widths };
    } finally {
        await task.destroy();
    }
}

describe('synthetic bank-layout and multi-currency coverage matrix', () => {
    test('verifies every native/text and manual-recovery layout entry in coverage-manifest.json', async () => {
        const manifest = JSON.parse(await readFile(fixtureUrl('coverage-manifest.json'), 'utf8')) as {
            entries: CoverageEntry[];
        };

        const nativeEntries = manifest.entries.filter(
            entry => entry.extractionMode === 'native' || entry.extractionMode === 'manual-recovery',
        );
        expect(nativeEntries.length).toBeGreaterThanOrEqual(14);

        for (const entry of nativeEntries) {
            const password = entry.protected ? 'Statement-QA-123' : undefined;
            const { pages, widths } = await loadFixturePages(entry.fixture, password);
            const prepared = prepareStatement(pages, widths, entry.currency);
            const problem = automaticImportProblem({ pages: textPages(pages) }, prepared.statement, 'Fixture account');
            if (entry.requiresColumnMapping || !entry.reconciled) {
                expect(problem, `${entry.fixture} should be blocked from automatic import`).toMatch(/^Could not (?:read|import)/);
            } else {
                expect(problem, `${entry.fixture} should be ready for automatic import`).toBeUndefined();
            }
            const parsed = entry.requiresColumnMapping
                ? parseGenericStatement(prepared.draft!, 0, entry.manualMapping!, entry.currency)
                : prepared.statement!;

            expect(parsed, `${entry.fixture} should auto-parse or have manualMapping`).toBeDefined();
            expect(parsed.rows, `${entry.fixture} row count`).toHaveLength(entry.expectedRows);
            expect(parsed.reconciled, `${entry.fixture} reconciled`).toBe(entry.reconciled);
            if (entry.exactRows) {
                expect(parsed.rows.map(({ sourceRowId, amountDate, description, amountType, amount }) => ({
                    sourceRowId, amountDate, description, amountType, amountMinor: toMinorUnits(amount, entry.currency),
                    balanceMinor: parsed.evidence?.[sourceRowId]?.runningPaise,
                })), `${entry.fixture} exact rows`).toEqual(entry.exactRows);
            }

            const byPage: Record<string, number> = {};
            let creditMinor = 0;
            let debitMinor = 0;
            for (const row of parsed.rows) {
                const page = /^p(\d+)-/.exec(row.sourceRowId)?.[1] ?? '1';
                byPage[page] = (byPage[page] ?? 0) + 1;
                const minor = toMinorUnits(row.amount, entry.currency);
                if (row.amountType === 'Credit') creditMinor += minor;
                else debitMinor += minor;
            }
            expect(byPage, `${entry.fixture} page counts`).toEqual(entry.pageToRowCount);
            expect(String(creditMinor), `${entry.fixture} credit`).toBe(entry.expectedCreditMinor);
            expect(String(debitMinor), `${entry.fixture} debit`).toBe(entry.expectedDebitMinor);
            expect(String(creditMinor - debitMinor), `${entry.fixture} net`).toBe(entry.expectedNetMinor);
        }
    });

    test.each([
        ['statement-missing-debit.pdf', /balances or totals/],
        ['statement-marked-table.pdf', /Could not (?:read|import)/],
    ])('blocks %s from automatic import', async (fixture, expected) => {
        const { pages, widths } = await loadFixturePages(fixture);
        const { statement } = prepareStatement(pages, widths);
        expect(automaticImportProblem({ pages: textPages(pages) }, statement, 'Fixture account')).toMatch(expected);
    });

    test('validates regional number parsing, 0/2/3-decimal fractions, and cross-currency mismatches', async () => {
        expect(money('$1,234.56', 'Credit', 'USD')).toBe(123_456);
        expect(money('€1.234,56', 'Credit', 'EUR')).toBe(123_456);
        expect(money('£1,200.50', 'Credit', 'GBP')).toBe(120_050);
        expect(money('¥12,500', 'Credit', 'JPY')).toBe(12_500);
        expect(money('1,250.375', 'Credit', 'KWD')).toBe(1_250_375);
        expect(money('CA$ 1,250.50', 'Credit', 'CAD')).toBe(125_050);
        expect(money('(CA$ 1,250.50)', 'balance', 'CAD')).toBe(-125_050);
        expect(money('CHF 1’234.50', 'Credit', 'CHF')).toBe(123_450);
        expect(money('1\u202f234,50 EUR', 'Credit', 'EUR')).toBe(123_450);
        expect(money('CA$ 12.50', 'Credit', 'USD')).toBeUndefined();
        expect(money('-$12.50 CR', 'balance', 'CAD')).toBeUndefined();
        expect(money('12 34,50', 'Credit', 'EUR')).toBeUndefined();

        // Excess decimal places for currency exponent are rejected rather than truncated.
        expect(money('12.345', 'Debit', 'USD')).toBeUndefined();
        expect(money('1.234,567', 'Debit', 'EUR')).toBeUndefined();
        expect(money('12.50', 'Debit', 'JPY')).toBeUndefined();
        expect(money('1.2345', 'Debit', 'KWD')).toBeUndefined();

        const eur = await loadFixturePages('statement-european-eur.pdf');
        expect(() => prepareStatement(eur.pages, eur.widths, 'INR')).toThrow('Only INR');
        expect(() => prepareStatement(eur.pages, eur.widths, 'USD')).toThrow('does not match the selected USD account');
    });
});
