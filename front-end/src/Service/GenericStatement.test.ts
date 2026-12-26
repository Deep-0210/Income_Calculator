import { expect, test } from 'vitest';
import { PositionedText } from '../Components/Types/StatementImport';
import { parseGenericStatement } from './StatementParsers/GenericStatement';
import { prepareStatement } from './StatementParsers';

const starts = [25, 120, 220, 340, 430, 520];
function line(page: number, y: number, cells: string[], offset = 0): PositionedText[] {
    return cells.flatMap((text, index) => text ? [{
        text, page, y, x: starts[index] + offset, width: text.length * 4.5, height: 10,
    }] : []);
}

test('detects a header from an unfamiliar bank and uses transaction dates across shifted repeated headers', () => {
    const labels = ['Posting Date', 'Value Date', 'Payment Details', 'Money Out', 'Money In', 'Available Balance'];
    const prepared = prepareStatement([
        [
            ...line(1, 745, ['Example Bank statement INR']),
            ...line(1, 690, labels),
            ...line(1, 661, ['30/01/2026', '31/01/2026', 'Transfer received', '', '200.00', '1,200.00']),
            ...line(1, 648, ['', '', 'Invoice 204']),
            ...line(1, 631, ['31/01/2026', '01/02/2026', 'Card payment', '55.50', '', '1,144.50']),
        ],
        [
            ...line(2, 690, labels, 14),
            ...line(2, 660, ['01/02/2026', '02/02/2026', 'Refund', '', '5.50', '1,150.00'], 14),
        ],
    ]);
    expect(prepared.statement).toMatchObject({
        parserId: 'generic-text-statement', reconciled: true, statementFrom: '2026-01-30', statementTo: '2026-02-01',
    });
    expect(prepared.statement?.rows).toEqual([
        { sourceRowId: 'p1-r3', amountDate: '2026-01-30', description: 'Transfer received Invoice 204', amount: 200, amountType: 'Credit' },
        { sourceRowId: 'p1-r5', amountDate: '2026-01-31', description: 'Card payment', amount: 55.5, amountType: 'Debit' },
        { sourceRowId: 'p2-r2', amountDate: '2026-02-01', description: 'Refund', amount: 5.5, amountType: 'Credit' },
    ]);
});

test('recognizes signed amounts and lettered dates without assuming a bank or an amount direction', () => {
    const { statement } = prepareStatement([[
        ...line(1, 700, ['Date', 'Memo', 'Amount (INR)', 'Balance']),
        ...line(1, 680, ['14 Jan 2026', 'Deposit', '+500.00', '1,500.00']),
        ...line(1, 660, ['Jan 15, 2026', 'Fee', '(45.50)', '1,454.50']),
        ...line(1, 640, ['16-Jan-26', 'Transfer', '50.00 (Cr)', '1,504.50']),
    ]]);
    expect(statement?.rows.map(row => [row.amountDate, row.amountType, row.amount])).toEqual([
        ['2026-01-14', 'Credit', 500], ['2026-01-15', 'Debit', 45.5], ['2026-01-16', 'Credit', 50],
    ]);
    expect(statement?.reconciled).toBe(true);
});

test('keeps a long split memo together and reads amounts aligned left of the debit heading', () => {
    const { statement } = prepareStatement([[
        ...line(1, 700, ['Date', 'Memo', '', 'Debit', 'Credit', 'Balance']),
        ...line(1, 680, ['2026-01-02', 'Monthly service charge', '', '', '', '975.00']),
        { page: 1, y: 680, x: 258, width: 28, height: 10, text: 'for Jan' },
        { page: 1, y: 680, x: 304, width: 24, height: 10, text: '25.00' },
        ...line(1, 660, ['2026-01-03', 'Refund', '', '', '45.00', '1,020.00']),
    ]]);
    expect(statement?.rows).toEqual([
        expect.objectContaining({ description: 'Monthly service charge for Jan', amountType: 'Debit', amount: 25 }),
        expect.objectContaining({ description: 'Refund', amountType: 'Credit', amount: 45 }),
    ]);
    expect(statement?.reconciled).toBe(true);
});

test.each([
    ['14', 'Jan', '2026', '2026-01-14'],
    ['Jan', '14,', '2026', '2026-01-14'],
])('uses the physical anchor of split OCR dates starting with %s %s', (first, second, third, iso) => {
    const position = { x: 440, y: 1350 };
    const locator = 'p1-o1350-440';
    const { statement } = prepareStatement([[
        ...line(1, 700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...line(1, 680, ['', 'Payout', '', '100.00', '1,100.00']),
        { text: first, page: 1, y: 680, x: 25, width: 12, height: 10, source: 'ocr', confidence: 98, locator, position },
        { text: second, page: 1, y: 680, x: 41, width: 15, height: 10, source: 'ocr', confidence: 98 },
        { text: third, page: 1, y: 680, x: 59, width: 17, height: 10, source: 'ocr', confidence: 98 },
        ...line(1, 650, ['2026-01-15', 'Fee', '10.00', '', '1,090.00']),
    ]]);
    expect(statement?.rows[0]).toMatchObject({ sourceRowId: locator, amountDate: iso, description: 'Payout' });
    expect(statement?.evidence?.[locator]).toEqual({ position, runningPaise: 110_000 });
});

test('uses a debit or credit indicator with a single unsigned amount', () => {
    const { statement } = prepareStatement([[
        ...line(1, 700, ['Txn Date', 'Description', 'Transaction Amount', 'Dr/Cr', 'Balance']),
        ...line(1, 680, ['2026-01-02', 'Payment', '25.00', 'DR', '975.00']),
        ...line(1, 660, ['2026-01-03', 'Deposit', '45.00', 'CR', '1,020.00']),
    ]]);
    expect(statement?.rows.map(row => [row.amountType, row.amount])).toEqual([['Debit', 25], ['Credit', 45]]);
    expect(statement?.reconciled).toBe(true);
});

test('reads unmarked positive amounts alongside signed debits when balances verify the convention', () => {
    const page = [
        ...line(1, 700, ['Date', 'Description', 'Amount', 'Balance']),
        ...line(1, 675, ['2026-04-15', 'Deposit', '100.00', '1,100.00']),
        ...line(1, 650, ['2026-04-16', 'Fee', '-10.00', '1,090.00']),
    ];
    expect(prepareStatement([page]).statement?.rows.map(row => row.amountType)).toEqual(['Credit', 'Debit']);
    const wrong = page.map(item => item.text === '1,090.00' ? { ...item, text: '1,110.00' } : item);
    expect(prepareStatement([wrong]).statement).toBeUndefined();
});

test('combines wrapped column headings and reads a newer-to-older transaction table', () => {
    const { statement } = prepareStatement([[
        ...line(1, 704, ['Transaction', 'Payment', 'Debit', 'Credit', 'Running']),
        ...line(1, 694, ['Date', 'Details', 'Amount', 'Amount', 'Balance']),
        ...line(1, 680, ['2026-01-03', 'Refund', '', '15.00', '1,005.00']),
        ...line(1, 660, ['2026-01-02', 'Charge', '10.00', '', '990.00']),
    ]]);
    expect(statement?.rows.map(row => [row.amountType, row.amount])).toEqual([['Credit', 15], ['Debit', 10]]);
    expect(statement?.reconciled).toBe(true);
});

test('offers numbered columns when a text table has no header', () => {
    const { statement, draft } = prepareStatement([[
        ...line(1, 680, ['2026-01-02', 'Transfer', '', '15.00(Cr)', '1,005.00']),
        ...line(1, 660, ['2026-01-03', 'Charge', '10.00(Dr)', '', '995.00']),
    ]]);
    expect(statement).toBeUndefined();
    expect(draft?.layouts[0].columns).toHaveLength(5);
    const mapped = parseGenericStatement(draft!, 0, {
        date: 0, description: 1, debit: 2, credit: 3, balance: 4, mode: 'separate', dateOrder: 'as-written',
    });
    expect(mapped.rows.map(row => row.amount)).toEqual([15, 10]);
    expect(mapped.reconciled).toBe(true);
});

test('requires a manual date order when slash dates are ambiguous and keeps source IDs stable when remapped', () => {
    const prepared = prepareStatement([[
        ...line(1, 700, ['Date', 'Particulars', 'Debit', 'Credit', 'Balance']),
        ...line(1, 680, ['02/03/2026', 'Payment', '50.00', '', '950.00']),
        ...line(1, 660, ['02/04/2026', 'Refund', '', '5.00', '955.00']),
    ]]);
    expect(prepared.statement).toBeUndefined();
    const draft = prepared.draft!;
    const mapping = draft.layouts[0].mapping;
    const monthFirst = parseGenericStatement(draft, 0, { ...mapping, dateOrder: 'month-first' });
    const dayFirst = parseGenericStatement(draft, 0, { ...mapping, dateOrder: 'day-first' });
    expect(monthFirst.rows.map(row => row.amountDate)).toEqual(['2026-02-03', '2026-02-04']);
    expect(dayFirst.rows.map(row => row.amountDate)).toEqual(['2026-03-02', '2026-04-02']);
    expect(monthFirst.rows.map(row => row.sourceRowId)).toEqual(dayFirst.rows.map(row => row.sourceRowId));
});

test('lets users map unfamiliar header labels without guessing which column is a credit', () => {
    const { statement, draft } = prepareStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['23/02/2026', 'Customer payment', '', '800.00', '1,800.00']),
        ...line(1, 660, ['24/02/2026', 'Service fee', '40.00', '', '1,760.00']),
    ]]);
    expect(statement).toBeUndefined();
    const mapped = parseGenericStatement(draft!, 0, {
        date: 0, description: 1, debit: 2, credit: 3, balance: 4, mode: 'separate', dateOrder: 'day-first',
    });
    expect(mapped.rows.map(row => row.amountType)).toEqual(['Credit', 'Debit']);
    expect(mapped.reconciled).toBe(true);
});

test('keeps contradictory amounts out of automatic selection and blocks known foreign currencies', () => {
    const rows = [
        ...line(1, 700, ['Date', 'Description', 'Debit', 'Credit']),
        ...line(1, 680, ['23/02/2026', 'Conflicting', '20.00', '10.00']),
        ...line(1, 660, ['24/02/2026', 'Deposit', '', '5.00']),
    ];
    const { statement, draft } = prepareStatement([rows]);
    expect(statement).toBeUndefined();
    const mapped = parseGenericStatement(draft!, 0, draft!.layouts[0].mapping);
    expect(mapped.rows.map(row => row.amount)).toEqual([0, 5]);
    expect(mapped.reconciled).toBe(false);
    expect(mapped.issues[0].message).toMatch(/amount direction/);
    expect(() => prepareStatement([[
        ...line(1, 700, ['Date', 'Description', 'Debit (USD)', 'Credit (USD)']),
        ...line(1, 680, ['23/02/2026', 'Payment', '20.00']),
    ]])).toThrow('Only INR');
});

test('auto-maps staggered 3-line wrapped headers and split punctuation in the layout-agnostic parser', () => {
    const page1 = [
        { text: 'Txn', page: 1, y: 740, x: 96, width: 22, height: 10 },
        { text: 'Debit', page: 1, y: 740, x: 361, width: 25, height: 10 },
        { text: 'Credit', page: 1, y: 740, x: 439, width: 28, height: 10 },
        { text: 'Date', page: 1, y: 732.5, x: 42, width: 22, height: 10 },
        { text: 'Particulars', page: 1, y: 732.5, x: 220, width: 48, height: 10 },
        { text: 'Balance(', page: 1, y: 732.5, x: 509, width: 37, height: 10 },
        { text: ')', page: 1, y: 732.5, x: 553, width: 4, height: 10 },
        { text: 'Id', page: 1, y: 725, x: 102, width: 12, height: 10 },
        { text: 'Amount(', page: 1, y: 725, x: 349, width: 37, height: 10 },
        { text: ')', page: 1, y: 725, x: 393, width: 4, height: 10 },
        { text: 'Amount(', page: 1, y: 725, x: 429, width: 37, height: 10 },
        { text: ')', page: 1, y: 725, x: 473, width: 4, height: 10 },
        { text: '15-06-2026', page: 1, y: 704, x: 29, width: 46, height: 10 },
        { text: 'V1001', page: 1, y: 704, x: 99, width: 32, height: 10 },
        { text: 'Consulting payout', page: 1, y: 704, x: 179, width: 70, height: 10 },
        { text: '5,000.00(Cr)', page: 1, y: 704, x: 428, width: 52, height: 10 },
        { text: '15,000.00(Cr)', page: 1, y: 704, x: 507, width: 55, height: 10 },
        { text: '16-06-2026', page: 1, y: 682, x: 29, width: 46, height: 10 },
        { text: 'V1002', page: 1, y: 682, x: 99, width: 32, height: 10 },
        { text: 'Hosting fee', page: 1, y: 682, x: 179, width: 50, height: 10 },
        { text: '250.00(Dr)', page: 1, y: 682, x: 350, width: 45, height: 10 },
        { text: '14,750.00(Cr)', page: 1, y: 682, x: 507, width: 55, height: 10 },
    ];
    const prepared = prepareStatement([page1], [595], 'INR');
    expect(prepared.statement).toMatchObject({
        parserId: 'generic-text-statement',
        reconciled: true,
    });
    expect(prepared.statement?.rows).toEqual([
        { sourceRowId: 'p1-r4', amountDate: '2026-06-15', reference: 'V1001', description: 'Consulting payout', amount: 5000, amountType: 'Credit' },
        { sourceRowId: 'p1-r5', amountDate: '2026-06-16', reference: 'V1002', description: 'Hosting fee', amount: 250, amountType: 'Debit' },
    ]);
});

test('parses multilingual SEPA column headers and ignores brought-forward phantom rows', () => {
    const prepared = prepareStatement([[
        ...line(1, 740, ['Currency: EUR']),
        ...line(1, 700, ['Buchungstag', 'Verwendungszweck', 'Ausgaben', 'Einnahmen', 'Saldo']),
        ...line(1, 680, ['14.03.2026', 'Brought Forward', '', '', '1.000,00']),
        ...line(1, 660, ['15.03.2026', 'Honorar Gutschrift', '', '2.500,00', '3.500,00']),
        ...line(1, 640, ['16.03.2026', 'Kontofuehrung', '15,50', '', '3.484,50']),
        ...line(1, 620, ['', 'Carried Forward', '', '', '3.484,50']),
    ]], [595], 'EUR');
    expect(prepared.statement).toMatchObject({
        parserId: 'generic-text-statement',
        currency: 'EUR',
        reconciled: true,
        issues: [],
    });
    expect(prepared.statement?.rows).toEqual([
        { sourceRowId: 'p1-r4', amountDate: '2026-03-15', description: 'Honorar Gutschrift', amount: 2500, amountType: 'Credit' },
        { sourceRowId: 'p1-r5', amountDate: '2026-03-16', description: 'Kontofuehrung', amount: 15.5, amountType: 'Debit' },
    ]);
});

test('reconciles a later page with reordered debit and credit columns', () => {
    const first = [
        ...line(1, 700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...line(1, 680, ['2026-04-15', 'Deposit', '', '100.00', '1,100.00']),
        ...line(1, 655, ['2026-04-16', 'Fee', '10.00', '', '1,090.00']),
    ];
    const second = [
        ...line(2, 700, ['Date', 'Description', 'Credit', 'Debit', 'Balance']),
        ...line(2, 680, ['2026-04-17', 'Payment', '', '25.00', '1,065.00']),
    ];
    const { statement } = prepareStatement([first, second]);
    expect(statement?.rows.map(({ description, amountType }) => [description, amountType])).toEqual([
        ['Deposit', 'Credit'], ['Fee', 'Debit'], ['Payment', 'Debit'],
    ]);
    expect(statement?.issues).toEqual([]);
    expect(statement?.reconciled).toBe(true);

    const badBalance = second.map(item => item.text === '1,065.00' ? { ...item, text: '1,075.00' } : item);
    const failed = prepareStatement([first, badBalance]).statement;
    expect(failed?.rows).toHaveLength(2);
    expect(failed?.issues).toContainEqual(expect.objectContaining({ page: 2, pageReview: true }));
});

test('declines a table without headings when the balances do not verify the inferred roles', () => {
    const body = [
        ...line(1, 690, ['2026-04-15', 'Deposit', '', '100.00', '1,100.00']),
        ...line(1, 670, ['2026-04-16', 'Fee', '10.00', '', '1,090.00']),
        ...line(1, 650, ['2026-04-17', 'Payment', '25.00', '', '1,065.00']),
    ];
    expect(prepareStatement([body]).statement?.reconciled).toBe(true);
    const corrupt = body.map(item => item.text === '1,065.00' ? { ...item, text: '1,075.00' } : item);
    expect(prepareStatement([corrupt]).statement).toBeUndefined();
});

test('picks up shifted semantically equivalent column labels on continuation pages', () => {
    const { statement } = prepareStatement([
        [
            ...line(1, 700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
            ...line(1, 680, ['2026-04-15', 'Deposit', '', '100.00', '1,100.00']),
        ],
        [
            ...line(2, 700, ['Date', 'Memo', 'Paid Out', 'Paid In', 'Running Balance'], 48),
            ...line(2, 680, ['2026-04-16', 'Fee', '10.00', '', '1,090.00'], 48),
        ],
    ]);
    expect(statement?.rows.map(row => [row.description, row.amountType])).toEqual([['Deposit', 'Credit'], ['Fee', 'Debit']]);
    expect(statement?.reconciled).toBe(true);
});

test('uses printed totals even when all adjacent balances agree', () => {
    const { statement } = prepareStatement([[
        ...line(1, 720, ['Opening balance: 1,000.00']),
        ...line(1, 700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...line(1, 680, ['2026-04-15', 'Deposit', '', '100.00', '1,100.00']),
        ...line(1, 655, ['2026-04-16', 'Fee', '10.00', '', '1,090.00']),
        ...line(1, 630, ['Total debits: 10.00']),
        ...line(1, 610, ['Total credits: 150.00']),
        ...line(1, 590, ['Closing balance: 1,140.00']),
    ]]);
    expect(statement?.rows).toHaveLength(2);
    expect(statement?.reconciled).toBe(false);
    expect(statement?.issues.map(issue => issue.message)).toEqual([
        expect.stringMatching(/Total deposits.*50\.00/),
        expect.stringMatching(/Calculated closing balance.*50\.00/),
    ]);
});

test('requires confirmation for a dollar symbol with no explicit currency code', () => {
    const page = [
        ...line(1, 700, ['Date', 'Description', 'Signed Amount ($)', 'Balance ($)']),
        ...line(1, 680, ['2026-04-15', 'Credit', '+$100.00', '$1,100.00']),
        ...line(1, 655, ['2026-04-16', 'Fee', '-$10.00', '$1,090.00']),
    ];
    expect(prepareStatement([page], [595], 'CAD').statement).toMatchObject({ detectedCurrency: null, reconciled: true, currency: 'CAD' });
    expect(() => prepareStatement([page], [595], 'INR')).toThrow('Only INR');
    const foreign = page.map(item => item.text === '-$10.00' ? { ...item, text: '-US$10.00' } : item);
    expect(() => prepareStatement([foreign], [595], 'CAD')).toThrow('uses USD');
});
