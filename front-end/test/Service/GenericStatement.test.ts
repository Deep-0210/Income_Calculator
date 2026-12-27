import { expect, test } from 'vitest';
import { PositionedText } from '../../src/Components/Types/StatementImport';
import { parseGenericStatement } from '../../src/Service/StatementParsers/GenericStatement';
import { markedTableDraft } from '../../src/Service/StatementParsers/GenericStatementLayout';
import { statementMetadata } from '../../src/Service/StatementParsers/StatementText';
import { prepareStatement } from '../../src/Service/StatementParsers';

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

test('refines centered date and wide amount boundaries without leaking narration numbers or cross-page envelopes', () => {
    const col = (page: number, y: number, items: Array<[string, number, number?]>): PositionedText[] =>
        items.map(([text, x, width]) => ({
            text, page, y, x, width: width ?? text.length * 4.2, height: 10,
        }));

    const page1 = [
        ...col(1, 760, [['UNIVERSAL BANK', 40], ['From : 15/12/2025 To : 30/11/2026', 320]]),
        ...col(1, 745, [['Page No .: 1', 490]]),
        ...col(1, 710, [
            ['Date', 44, 18], ['Narration', 150, 38], ['Value Dt', 355, 34],
            ['Withdrawal Amt.', 420, 62], ['Deposit Amt.', 495, 50], ['Closing Balance', 555, 60],
        ]),
        // Left-aligned date at x=32..66 and narration starting at x=72 (left of header midpoint 106),
        // plus store number 400001 at x=300 inside narration (right of naive midpoint 271)
        ...col(1, 685, [
            ['15/12/25', 32, 34], ['STORE', 72, 26], ['400001', 300, 26],
            ['15/12/25', 352, 34], ['15,000.00', 440, 42], ['85,000.00', 570, 45],
        ]),
        ...col(1, 672, [['DOWNTOWN BRANCH', 72, 70]]),
        ...col(1, 650, [
            ['16/12/25', 32, 34], ['REVERSAL ENTRY PART 1', 72, 90],
            ['16/12/25', 352, 34], ['-5,000.00', 440, 42], ['90,000.00', 570, 45],
        ]),
        ...col(1, 40, [['This is a computer generated statement and does not require signature', 40]]),
    ];

    const page2 = [
        ...col(2, 760, [['UNIVERSAL BANK', 40], ['From : 15/12/2025 To : 30/11/2026', 320]]),
        ...col(2, 745, [['Page No .: 2', 490]]),
        // Wrapped narration continuation across headerless page break
        ...col(2, 710, [['PART 2 ACROSS PAGE', 72, 78]]),
        ...col(2, 680, [
            ['17/12/25', 32, 34], ['CLIENT INVOICE', 72, 65],
            ['17/12/25', 352, 34], ['20,000.00', 503, 42], ['1,10,000.00', 562, 53],
        ]),
        // 2-line horizontal summary grid
        ...col(2, 620, [['Opening Balance', 60, 66], ['Debits', 200, 26], ['Credits', 300, 28], ['Closing Bal', 420, 46]]),
        ...col(2, 605, [['1,00,000.00', 60, 50], ['10,000.00', 200, 42], ['20,000.00', 300, 42], ['1,10,000.00', 420, 50]]),
        ...col(2, 40, [['This is a computer generated statement and does not require signature', 40]]),
    ];

    const { statement } = prepareStatement([page1, page2], [640, 640], 'INR');
    expect(statement).toMatchObject({
        parserId: 'generic-text-statement',
        reconciled: true,
        issues: [],
        openingBalancePaise: 10000000,
        closingBalancePaise: 11000000,
    });
    expect(statement?.rows).toEqual([
        { sourceRowId: 'p1-r4', amountDate: '2025-12-15', description: 'STORE 400001 DOWNTOWN BRANCH', amount: 15000, amountType: 'Debit' },
        { sourceRowId: 'p1-r6', amountDate: '2025-12-16', description: 'REVERSAL ENTRY PART 1 PART 2 ACROSS PAGE', amount: 5000, amountType: 'Credit' },
        { sourceRowId: 'p2-r4', amountDate: '2025-12-17', description: 'CLIENT INVOICE', amount: 20000, amountType: 'Credit' },
    ]);
});

test('supports Dutch, French, and Italian bank column labels globally', () => {
    const { statement } = prepareStatement([[
        ...line(1, 740, ['Currency: EUR']),
        ...line(1, 700, ['Datum', 'Omschrijving', 'Af', 'Bij', 'Saldo']),
        ...line(1, 680, ['2026-05-01', 'Albert Heijn', '24,50', '', '975,50']),
        ...line(1, 660, ['2026-05-02', 'Salaris', '', '2.400,00', '3.375,50']),
    ]], [595], 'EUR');
    expect(statement?.reconciled).toBe(true);
    expect(statement?.rows.map(row => [row.amountDate, row.description, row.amount, row.amountType])).toEqual([
        ['2026-05-01', 'Albert Heijn', 24.5, 'Debit'],
        ['2026-05-02', 'Salaris', 2400, 'Credit'],
    ]);
});

test('extends one marked PDF table box across multiple pages and resolves ambiguous dates globally', () => {
    const mk = (page: number, y: number, items: Array<[string, number, number]>): PositionedText[] =>
        items.map(([text, x, posY]) => ({
            text, page, y, x, width: text.length * 4, height: 10,
            position: { x: Math.round((x / 600) * 10_000), y: posY },
        }));

    const page1 = [
        ...mk(1, 700, [['Date', 50, 1200], ['Description', 150, 1200], ['Debit', 350, 1200], ['Credit', 430, 1200], ['Balance', 510, 1200]]),
        ...mk(1, 670, [['01/03/2026', 50, 1500], ['March Opening Payout', 150, 1500], ['200.00', 430, 1500], ['1,200.00', 510, 1500]]),
    ];
    const page2 = [
        ...mk(2, 700, [['Date', 50, 1200], ['Description', 150, 1200], ['Debit', 350, 1200], ['Credit', 430, 1200], ['Balance', 510, 1200]]),
        ...mk(2, 670, [['15/03/2026', 50, 1500], ['Mid-month Utility', 150, 1500], ['50.00', 350, 1500], ['1,150.00', 510, 1500]]),
    ];

    const draft = markedTableDraft(
        page1,
        { page: 1, bounds: { left: 400, top: 1000, right: 9500, bottom: 3000 }, header: page1[0].position!, allPages: true },
        0,
        statementMetadata([]),
        undefined,
        600,
        [{ page: 2, items: page2, rotation: 0 }],
    );

    expect(draft.layouts[0].mapping.dateOrder).toBe('day-first');
    const statement = parseGenericStatement(draft, 0, draft.layouts[0].mapping, 'INR');
    expect(statement.reconciled).toBe(true);
    expect(statement.rows).toEqual([
        { sourceRowId: 'p1-r2', amountDate: '2026-03-01', description: 'March Opening Payout', reference: undefined, amount: 200, amountType: 'Credit' },
        { sourceRowId: 'p2-r2', amountDate: '2026-03-15', description: 'Mid-month Utility', reference: undefined, amount: 50, amountType: 'Debit' },
    ]);
});

test('reads side-by-side dual-column PDF pages sequentially while keeping original source coordinates', () => {
    const token = (text: string, x: number, y: number, locator?: string): PositionedText => ({
        text,
        page: 1,
        x,
        y,
        width: text.length * 4.5,
        height: 10,
        locator,
        position: { x: Math.round((x / 600) * 10_000), y: Math.round(((792 - y) / 792) * 10_000) },
    });

    const page: PositionedText[] = [
        // Spanning banner above the dual panels containing dates across the midpoint must not inhibit splitting.
        { ...token('Statement Period: 01/05/2026 to 06/05/2026', 180, 755), width: 220 },
        token('Currency: USD', 40, 740),
        // Left panel header & rows
        token('Date', 40, 700),
        token('Description', 110, 700),
        token('Amount', 220, 700),
        token('01/05/2026', 40, 680, 'p1-L1'),
        token('Coffee Shop', 110, 680),
        token('-4.50', 220, 680),
        token('02/05/2026', 40, 660, 'p1-L2'),
        token('Payroll', 110, 660),
        token('+500.00', 220, 660),
        // Right panel header & rows on exact same y coordinates
        token('Date', 330, 700),
        token('Description', 400, 700),
        token('Amount', 510, 700),
        token('15/05/2026', 330, 680, 'p1-R1'),
        token('Bookstore', 400, 680),
        token('-19.25', 510, 680),
        token('16/05/2026', 330, 660, 'p1-R2'),
        token('Gas Station', 400, 660),
        token('-42.00', 510, 660),
    ];

    const { statement } = prepareStatement([page], [600], 'USD');
    expect(statement?.rows).toEqual([
        { sourceRowId: 'p1-L1', amountDate: '2026-05-01', description: 'Coffee Shop', amount: 4.5, amountType: 'Debit' },
        { sourceRowId: 'p1-L2', amountDate: '2026-05-02', description: 'Payroll', amount: 500, amountType: 'Credit' },
        { sourceRowId: 'p1-R1', amountDate: '2026-05-15', description: 'Bookstore', amount: 19.25, amountType: 'Debit' },
        { sourceRowId: 'p1-R2', amountDate: '2026-05-16', description: 'Gas Station', amount: 42, amountType: 'Debit' },
    ]);
    // Right-panel highlight evidence must retain its original right-half x coordinate (~5500/10000).
    expect(statement?.evidence?.['p1-R1']?.position?.x).toBe(5500);
});

test('infers headerless signed-amount balance-less statements while still rejecting unsigned-only single amounts', () => {
    const signedRows: PositionedText[] = [
        { text: 'Currency: USD', page: 1, y: 740, x: 40, width: 70, height: 10 },
        { text: '15/05/2026', page: 1, y: 700, x: 40, width: 50, height: 10 },
        { text: 'Uber Trip', page: 1, y: 700, x: 130, width: 60, height: 10 },
        { text: '-$18.50', page: 1, y: 700, x: 480, width: 45, height: 10 },
        { text: '16/05/2026', page: 1, y: 680, x: 40, width: 50, height: 10 },
        { text: 'Card Refund', page: 1, y: 680, x: 130, width: 60, height: 10 },
        { text: '+$25.00', page: 1, y: 680, x: 480, width: 45, height: 10 },
        { text: '17/05/2026', page: 1, y: 660, x: 40, width: 50, height: 10 },
        { text: 'Grocery Store', page: 1, y: 660, x: 130, width: 65, height: 10 },
        { text: '(64.20)', page: 1, y: 660, x: 480, width: 45, height: 10 },
    ];

    const parsed = prepareStatement([signedRows], [595], 'USD');
    expect(parsed.statement?.rows).toEqual([
        { sourceRowId: 'p1-r2', amountDate: '2026-05-15', description: 'Uber Trip', amount: 18.5, amountType: 'Debit' },
        { sourceRowId: 'p1-r3', amountDate: '2026-05-16', description: 'Card Refund', amount: 25, amountType: 'Credit' },
        { sourceRowId: 'p1-r4', amountDate: '2026-05-17', description: 'Grocery Store', amount: 64.2, amountType: 'Debit' },
    ]);

    const unsignedRows = signedRows.map(item => (
        item.x === 480 ? { ...item, text: item.text.replace(/[+$()-]/g, '') } : item
    ));
    const rejected = prepareStatement([unsignedRows], [595], 'USD');
    expect(rejected.statement).toBeUndefined();
});
