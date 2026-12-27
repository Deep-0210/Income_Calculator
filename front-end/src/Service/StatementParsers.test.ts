// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import { PositionedText } from '../Components/Types/StatementImport';
import { prepareStatement } from './StatementParsers';
import { parseGenericStatement } from './StatementParsers/GenericStatement';
import { markedHeaderOptions, markedTableDraft } from './StatementParsers/GenericStatementLayout';
import { statementMetadata } from './StatementParsers/StatementText';
import { originalPagePosition } from './StatementPageGeometry';

let pdf: typeof import('pdfjs-dist');
const fixture = (name: string) => new URL(`../../test/fixtures/${name}`, import.meta.url);

beforeAll(async () => {
    const legacyBuild = 'pdfjs-dist/legacy/build/pdf.mjs';
    pdf = await import(/* @vite-ignore */ legacyBuild);
});

async function fixturePages(name: string, password?: string) {
    const data = new Uint8Array(await readFile(fixture(name)));
    const task = pdf.getDocument({ data, password, useWasm: false, useSystemFonts: false, verbosity: pdf.VerbosityLevel.ERRORS });
    try {
        const doc = await task.promise;
        const pages: PositionedText[][] = [];
        for (let number = 1; number <= doc.numPages; number++) {
            const page = await doc.getPage(number);
            const content = await page.getTextContent();
            pages.push(content.items.flatMap(item => {
                if (!('str' in item)) return [];
                const x = item.transform[4];
                const y = item.transform[5];
                return [{
                    page: number, text: item.str, x, y, width: item.width, height: item.height,
                    position: originalPagePosition(page, x + item.width / 2, y + item.height / 3),
                }];
            }));
        }
        return pages;
    } finally {
        await task.destroy();
    }
}

async function prepareFixture(name: string, password?: string) {
    return prepareStatement(await fixturePages(name, password));
}

async function extract(name: string, password?: string) {
    const prepared = await prepareFixture(name, password);
    if (!prepared.statement) throw new Error('The fixture needs column mapping.');
    return prepared.statement;
}

describe('text-based statement parser', () => {
    test('extracts all six rows in source order with exact statement totals', async () => {
        const result = await extract('statement-synthetic.pdf');
        const expected = JSON.parse(await readFile(fixture('statement-synthetic.expected.json'), 'utf8'));
        expect(result.rows).toEqual(expected);
        expect(result).toMatchObject({
            detectedCurrency: 'INR', maskedAccountHint: '1234', statementFrom: '2026-12-01', statementTo: '2026-12-05',
            openingBalancePaise: 1_000_000, closingBalancePaise: 1_300_000,
            declaredCreditPaise: 400_000, declaredDebitPaise: 100_000, reconciled: true, issues: [],
        });
    });

    test('requires the user-supplied PDF password and reads the protected fixture with it', async () => {
        const file = 'statement-synthetic-protected.pdf';
        await expect(extract(file)).rejects.toMatchObject({ code: pdf.PasswordResponses.NEED_PASSWORD });
        await expect(extract(file, 'wrong-fixture-password')).rejects.toMatchObject({ code: pdf.PasswordResponses.INCORRECT_PASSWORD });
        const unlocked = await extract(file, 'Statement-QA-123');
        expect(unlocked.rows).toEqual((await extract('statement-synthetic.pdf')).rows);
        expect(unlocked.reconciled).toBe(true);
    });

    test('reports a missing withdrawal without inventing a transaction', async () => {
        const result = await extract('statement-missing-debit.pdf');
        expect(result.rows).toHaveLength(5);
        expect(result.reconciled).toBe(false);
        expect(result.issues.map(issue => issue.message).join(' ')).toContain('450.50');
    });

    test('leaves a visibly printed row with an unsupported date for manual recovery', async () => {
        const result = await extract('statement-manual-recovery.pdf');
        expect(result.rows).toHaveLength(5);
        expect(result.rows.some(row => row.description === 'Consulting fee')).toBe(false);
        expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ page: 2, message: expect.stringMatching(/unreadable transaction date/) })]));
    });

    test('keeps missing currency explicit and rejects foreign currency or empty extraction', async () => {
        expect((await extract('statement-currency-unknown.pdf')).detectedCurrency).toBeNull();
        await expect(extract('statement-currency-usd.pdf')).rejects.toThrow('Only INR');
        expect(() => prepareStatement([[]])).toThrow('No readable transaction text');
    });

    test('extracts and reconciles the 100-row statement', async () => {
        const result = await extract('statement-100-rows.pdf');
        expect(result.rows).toHaveLength(100);
        expect(new Set(result.rows.map(row => row.sourceRowId)).size).toBe(100);
        expect(result).toMatchObject({
            declaredCreditPaise: 500_000, declaredDebitPaise: 100_000,
            closingBalancePaise: 1_400_000, reconciled: true, issues: [],
        });
    });

    test('reads split savings headers, wrapped remarks, and parenthesized debit and credit markers across pages', async () => {
        const result = await extract('statement-savings-multiline.pdf');
        expect(result).toMatchObject({
            parserId: 'inr-savings-statement', detectedCurrency: 'INR', statementFrom: '2026-12-01', statementTo: '2026-12-04',
            maskedAccountHint: '1234', issues: [], reconciled: true,
        });
        expect(result.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-12-01', reference: 'QA-101', description: 'Customer transfer Account •••• 1234 Invoice 8', amountType: 'Credit', amount: 1250 },
            { sourceRowId: 'p1-r2', amountDate: '2026-12-02', reference: 'QA-102', description: 'Supply purchase', amountType: 'Debit', amount: 70.50 },
            { sourceRowId: 'p2-r1', amountDate: '2026-12-03', reference: 'QA-103', description: 'Service fee', amountType: 'Debit', amount: 2 },
            { sourceRowId: 'p2-r2', amountDate: '2026-12-04', reference: 'QA-104', description: 'Refund', amountType: 'Credit', amount: 50 },
        ]);
    });

    test('offers manual mapping for a PDF with unfamiliar columns and ambiguous dates', async () => {
        const { draft, statement } = await prepareFixture('statement-generic-columns.pdf');
        expect(statement).toBeUndefined();
        const result = parseGenericStatement(draft!, 0, {
            date: 0, description: 1, debit: 2, credit: 3, balance: 4, mode: 'separate', dateOrder: 'month-first',
        });
        expect(result.rows.map(row => [row.amountDate, row.amountType, row.amount])).toEqual([
            ['2026-02-03', 'Credit', 800], ['2026-02-04', 'Debit', 40],
        ]);
        expect(result.reconciled).toBe(true);
    });

    test('maps a marked region and header while excluding the adjacent table', async () => {
        const [first, second] = await fixturePages('statement-marked-table.pdf');
        const bounds = { left: 460, top: 2000, right: 7250, bottom: 3050 };
        const details = statementMetadata(['Currency: INR']);
        const header = markedHeaderOptions(first, bounds, details.redact)[0];
        expect(header.label).toBe('Booked Activity details Outgoing Incoming Ledger');
        const area = { page: 1, bounds, header: header.position };
        const earlier = first.find(item => item.text === '01/02/2026')!.position!;
        const draft = markedTableDraft(first, area, 0, details, { evidence: { 'p1-r40': { position: earlier } } });
        const mapping = { mode: 'separate', date: 0, description: 1, debit: 2, credit: 3, balance: 4, dateOrder: 'day-first' } as const;
        const parsed = parseGenericStatement(draft, 0, mapping);
        expect(parsed.rows.map(row => [row.description, row.amountType, row.amount])).toEqual([
            ['Product receipt', 'Credit', 1200.5], ['Office expense', 'Debit', 75.5],
        ]);
        expect(parsed.rows[0].sourceRowId).toBe('p1-r40');
        expect(parseGenericStatement(draft, 0, { ...mapping, description: undefined }).rows.map(row => row.sourceRowId))
            .toEqual(parsed.rows.map(row => row.sourceRowId));
        const continuation = markedTableDraft(second, { page: 2, bounds, header: null }, 0, details, undefined);
        expect(parseGenericStatement(continuation, 0, mapping).rows.map(row => [row.description, row.amount])).toEqual([
            ['Second receipt', 150], ['Delivery expense', 25],
        ]);
        const sideBounds = { ...bounds, left: 7400, right: 10_000 };
        const sideHeader = markedHeaderOptions(first, sideBounds, details.redact)[0];
        const side = parseGenericStatement(markedTableDraft(first, { page: 1, bounds: sideBounds, header: sideHeader.position }, 0, details, parsed), 0, {
            mode: 'separate', date: 0, description: 1, debit: 2, dateOrder: 'day-first',
        });
        expect(side.rows.map(row => row.description)).toEqual(['Paper', 'Pencils']);
        expect(new Set([...parsed.rows, ...side.rows].map(row => row.sourceRowId)).size).toBe(4);
        const foreign = first.map(item => item.text === 'Outgoing' ? { ...item, text: 'Debit amount (USD)' } : item);
        expect(() => parseGenericStatement(markedTableDraft(foreign, area, 0, details, undefined), 0, mapping))
            .toThrow('Only INR');
    });
});
