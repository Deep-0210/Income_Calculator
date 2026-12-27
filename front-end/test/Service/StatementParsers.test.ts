// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import { PositionedText } from '../../src/Components/Types/StatementImport';
import { prepareStatement } from '../../src/Service/StatementParsers';
import { parseGenericStatement } from '../../src/Service/StatementParsers/GenericStatement';
import { markedHeaderOptions, markedTableDraft } from '../../src/Service/StatementParsers/GenericStatementLayout';
import { statementMetadata } from '../../src/Service/StatementParsers/StatementText';
import { originalPagePosition } from '../../src/Service/StatementPageGeometry';

let pdf: typeof import('pdfjs-dist');
const fixture = (name: string) => new URL(`../fixtures/${name}`, import.meta.url);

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

    test('parses NetBanking HDFC layout with centered headers, Value Dt, cross-page envelope, numeric continuation, reversal, and summary table', () => {
        const token = (page: number, y: number, x: number, text: string, width = text.length * 4.5): PositionedText => ({
            page, y, x, width, height: 8, text,
        });
        const page1: PositionedText[] = [
            token(1, 780, 340, 'HDFC BANK LIMITED · DEMO BRANCH'),
            token(1, 714, 340, 'Currency'),
            token(1, 714, 397, ': INR'),
            token(1, 688, 340, 'Account No'),
            token(1, 688, 397, ': 50100000001234'),
            token(1, 620, 34, 'From : 01/11/2026'),
            token(1, 620, 154, 'To : 30/11/2026'),
            token(1, 620, 340, 'Statement of account'),
            token(1, 602, 40, 'Date', 19),
            token(1, 602, 144, 'Narration', 38),
            token(1, 602, 284, 'Chq./Ref.No.', 52),
            token(1, 602, 362, 'Value Dt', 33),
            token(1, 602, 405, 'Withdrawal Amt.', 64),
            token(1, 602, 491, 'Deposit Amt.', 52),
            token(1, 602, 564, 'Closing Balance', 62),
            token(1, 584, 34, '05/11/26', 32),
            token(1, 584, 72, 'UPI-MERCHANT PAY'),
            token(1, 584, 289, '0000100000000001'),
            token(1, 584, 362, '05/11/26', 32),
            token(1, 584, 438, '5,000.00'),
            token(1, 584, 595, '45,000.00'),
            token(1, 567, 72, '4-644914884654-PAYMENT ON DEMO'),
            token(1, 535, 34, '08/11/26', 32),
            token(1, 535, 72, 'ATW-REVERSAL'),
            token(1, 535, 289, '0000100000000002'),
            token(1, 535, 362, '08/11/26', 32),
            token(1, 535, 440, '-5,000.00'),
            token(1, 535, 595, '50,000.00'),
            token(1, 518, 34, '10/11/26', 32),
            token(1, 518, 72, 'NEFT SALARY'),
            token(1, 518, 289, '0000100000000003'),
            token(1, 518, 362, '10/11/26', 32),
            token(1, 518, 516, '10,000.00'),
            token(1, 518, 595, '60,000.00'),
        ];
        const page2: PositionedText[] = [
            token(2, 817, 290, 'Page No .: 2'),
            token(2, 688, 340, 'Account No'),
            token(2, 688, 397, ': 50100000001234'),
            token(2, 620, 34, 'From : 01/11/2026'),
            token(2, 620, 340, 'Statement of account'),
            token(2, 604, 72, 'PAYROLL BATCH'),
            token(2, 570, 68, 'STATEMENT SUMMARY :-'),
            token(2, 559, 132, 'Opening Balance', 66),
            token(2, 559, 425, 'Debits', 26),
            token(2, 559, 501, 'Credits', 28),
            token(2, 559, 572, 'Closing Bal', 46),
            token(2, 548, 146, '50,000.00', 40),
            token(2, 548, 425, '0.00', 26),
            token(2, 548, 493, '10,000.00', 40),
            token(2, 548, 576, '60,000.00', 40),
        ];

        const prepared = prepareStatement([page1, page2], [638, 638], 'INR');
        expect(prepared.statement).toBeDefined();
        const statement = prepared.statement!;
        expect(statement.reconciled).toBe(true);
        expect(statement.issues).toEqual([]);
        expect(statement.rows).toEqual([
            {
                sourceRowId: 'p1-r1',
                amountDate: '2026-11-05',
                reference: '0000100000000001',
                description: 'UPI-MERCHANT PAY 4-644914884654-PAYMENT ON DEMO',
                amountType: 'Debit',
                amount: 5000,
            },
            {
                sourceRowId: 'p1-r2',
                amountDate: '2026-11-08',
                reference: '0000100000000002',
                description: 'ATW-REVERSAL',
                amountType: 'Credit',
                amount: 5000,
            },
            {
                sourceRowId: 'p1-r3',
                amountDate: '2026-11-10',
                reference: '0000100000000003',
                description: 'NEFT SALARY PAYROLL BATCH',
                amountType: 'Credit',
                amount: 10000,
            },
        ]);
    });
});
