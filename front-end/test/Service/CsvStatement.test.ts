import { describe, expect, test } from 'vitest';
import { readCsvStatement, inspectCsvRecords } from '../../src/Service/StatementParsers/CsvStatement';
import { buildSavedMappingPayload } from '../../src/Service/StatementParsers/SavedMapping';
import type { SavedBankMapping } from '../../src/Components/Types/StatementImport';

function csvFile(content: string, name = 'statement.csv', type = 'text/csv') {
    const file = new File([content], name, { type });
    if (typeof file.arrayBuffer !== 'function') {
        const encoded = new TextEncoder().encode(content);
        Object.defineProperty(file, 'arrayBuffer', {
            value: async () => encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
        });
    }
    return file;
}

describe('CsvStatement universal CSV/TSV parser', () => {
    test('parses US/UK card CSVs with timestamps and signed amounts without a balance column', async () => {
        const csv = [
            'Date,Description,Amount',
            '2026-06-15T14:22:01Z,"Coffee, Downtown",-4.75',
            '2026-06-16 09:30:00-05:00,Employer Payroll,2500.00',
            '2026-06-17,Refund Transfer,+12.50',
        ].join('\n');

        const result = await readCsvStatement(csvFile(csv), 'Chase Checking ($ USD)', 'USD');
        expect(result.error).toBeUndefined();
        expect(result.statement?.parserId).toBe('generic-text-statement');
        expect(result.statement?.currency).toBe('USD');
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-06-15', description: 'Coffee, Downtown', reference: undefined, amount: 4.75, amountType: 'Debit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-06-16', description: 'Employer Payroll', reference: undefined, amount: 2500, amountType: 'Credit' },
            { sourceRowId: 'p1-r3', amountDate: '2026-06-17', description: 'Refund Transfer', reference: undefined, amount: 12.5, amountType: 'Credit' },
        ]);
        expect(result.statementHash).toMatch(/^[0-9a-f]{64}$/);
    });

    test('parses European semicolon CSVs with UTF-8 BOM, leading metadata rows, and comma decimals', async () => {
        const csv = '\uFEFF' + [
            'Account Number;DE89 3704 0044 0532 0130 00',
            'Currency;EUR',
            'Opening Balance;1.000,00',
            'Closing Balance;3.484,50',
            'Buchungstag;Verwendungszweck;Ausgaben;Einnahmen;Saldo',
            '15.03.2026;"Honorar, Projekt A";;"2.500,00";"3.500,00"',
            '16.03.2026;Kontofuehrung;"15,50";;"3.484,50"',
        ].join('\r\n');

        const result = await readCsvStatement(csvFile(csv, 'deutsche-bank.csv'), 'Deutsche Bank', 'EUR');
        expect(result.error).toBeUndefined();
        expect(result.statement).toMatchObject({
            currency: 'EUR',
            detectedCurrency: 'EUR',
            maskedAccountHint: '3000',
            reconciled: true,
            openingBalancePaise: 100000,
            closingBalancePaise: 348450,
        });
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r1', amountDate: '2026-03-15', description: 'Honorar, Projekt A', reference: undefined, amount: 2500, amountType: 'Credit' },
            { sourceRowId: 'p1-r2', amountDate: '2026-03-16', description: 'Kontofuehrung', reference: undefined, amount: 15.5, amountType: 'Debit' },
        ]);
    });

    test('supports sep=| directives, Excel quotes, and saved bank mappings on unfamiliar CSV headers', async () => {
        const csv = [
            'sep=|',
            'Booked|Transfer Text|Movement|Returned|Total',
            '03/04/2026|Opening payout||150.00|1150.00',
            '04/05/2026|"Account ""fee"""|10.00||1140.00',
            '05/06/2026|Another payout||25.00|1165.00',
        ].join('\n');

        const firstTry = inspectCsvRecords(csv, 'GBP');
        expect(firstTry.statement).toBeUndefined();
        expect(firstTry.draft?.layouts).toHaveLength(1);
        expect(firstTry.error).toMatch(/Map the columns manually/);

        const layout = firstTry.draft!.layouts[0];
        const savedMapping: SavedBankMapping = {
            _id: 'm'.repeat(24),
            bankId: 'b'.repeat(24),
            signature: 'test-csv-signature',
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
            ...buildSavedMappingPayload(layout, {
                date: 0,
                description: 1,
                debit: 2,
                credit: 3,
                balance: 4,
                mode: 'separate',
                dateOrder: 'day-first',
            }),
        };

        const secondTry = inspectCsvRecords(csv, 'GBP', [savedMapping]);
        expect(secondTry.error).toBeUndefined();
        expect(secondTry.statement?.reconciled).toBe(true);
        expect(secondTry.statement?.rows.map(row => [row.amountDate, row.description, row.amountType])).toEqual([
            ['2026-04-03', 'Opening payout', 'Credit'],
            ['2026-05-04', 'Account "fee"', 'Debit'],
            ['2026-06-05', 'Another payout', 'Credit'],
        ]);
    });

    test('blocks foreign or mixed-currency CSV exports and binary masqueraded PDFs', async () => {
        const multiCurrency = [
            'Date,Description,Amount,Currency,Balance',
            '2026-06-01,Lunch,-12.00,EUR,100.00',
            '2026-06-02,Salary,500.00,USD,600.00',
        ].join('\n');
        const mixed = await readCsvStatement(csvFile(multiCurrency), 'Wallet', 'USD');
        expect(mixed.statement).toBeUndefined();
        expect(mixed.error).toMatch(/multiple currencies including EUR/);

        const fakePdf = csvFile('%PDF-1.7 fake header', 'statement.csv');
        await expect(readCsvStatement(fakePdf, 'Bank', 'INR')).rejects.toThrow(/This file is a PDF/);
    });

    test('parses fixed-width aligned .txt statements with dashed separators and wrapped descriptions', async () => {
        const txt = [
            'BANK STATEMENT        Account No: XXXX 4821        Currency: INR',
            '------------------------------------------------------------------------------------',
            'Date        Description                 Withdrawal     Deposit       Closing Balance',
            '------------------------------------------------------------------------------------',
            '15/12/2025  SALARY DEPOSIT                             50,000.00          60,000.00',
            '16/12/2025  UPI-SWIGGY ORDER NO 4201     1,250.00                         58,750.00',
            '            BANGALORE RETAIL',
            '------------------------------------------------------------------------------------',
        ].join('\n');

        const result = await readCsvStatement(csvFile(txt, 'statement.txt', 'text/plain'), 'Bank', 'INR');
        expect(result.error).toBeUndefined();
        expect(result.statement?.maskedAccountHint).toBe('4821');
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.rows).toEqual([
            { sourceRowId: 'p1-r3', amountDate: '2025-12-15', description: 'SALARY DEPOSIT', amount: 50000, amountType: 'Credit' },
            { sourceRowId: 'p1-r4', amountDate: '2025-12-16', description: 'UPI-SWIGGY ORDER NO 4201 BANGALORE RETAIL', amount: 1250, amountType: 'Debit' },
        ]);
    });

    test('parses pipe-delimited .txt bank statements', async () => {
        const txt = [
            'Txn Date|Particulars|Debit|Credit|Balance',
            '2026-08-01|Client Transfer||3,200.00|13,200.00',
            '2026-08-02|ATM Cash|200.00||13,000.00',
        ].join('\n');

        const result = await readCsvStatement(csvFile(txt, 'export.txt', 'text/plain'), 'Checking', 'INR');
        expect(result.error).toBeUndefined();
        expect(result.statement?.reconciled).toBe(true);
        expect(result.statement?.rows).toHaveLength(2);
    });
});
