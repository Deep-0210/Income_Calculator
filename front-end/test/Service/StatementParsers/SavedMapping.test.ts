import { expect, test } from 'vitest';
import type { PositionedText, SavedBankMapping } from '../../../src/Components/Types/StatementImport';
import { inspectGenericStatement } from '../../../src/Service/StatementParsers/GenericStatementLayout';
import { buildSavedMappingPayload, describeSavedMapping, matchSavedMappings } from '../../../src/Service/StatementParsers/SavedMapping';

const starts = [25, 120, 220, 340, 430];

function line(page: number, y: number, cells: string[], offset = 0): PositionedText[] {
    return cells.flatMap((text, index) => (
        text
            ? [{ text, page, y, x: starts[index] + offset, width: text.length * 4.5, height: 10 }]
            : []
    ));
}

function asSavedMapping(
    id: string,
    draft: ReturnType<typeof inspectGenericStatement>,
    layoutIndex: number,
    mapping: Parameters<typeof buildSavedMappingPayload>[1],
): SavedBankMapping {
    const payload = buildSavedMappingPayload(draft.layouts[layoutIndex], mapping);
    return {
        _id: id,
        bankId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        signature: `${id.padEnd(64, '0')}`.slice(0, 64),
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        ...payload,
    };
}

test('builds sanitized structural mapping payloads with no raw labels or statement details', () => {
    const pages = [[
        ...line(1, 740, ['Account Number 1234567890 Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Ledger Balance']),
        ...line(1, 680, ['23/02/2026', 'Customer payment', '', '800.00', '1,800.00']),
    ]];
    const draft = inspectGenericStatement(pages, [600]);
    const payload = buildSavedMappingPayload(draft.layouts[0], {
        mode: 'separate',
        dateOrder: 'day-first',
        date: 0,
        description: 1,
        debit: 2,
        credit: 3,
        balance: 4,
    });

    expect(Object.keys(payload).sort()).toEqual([
        'columns', 'hasHeader', 'mapping', 'parserId', 'parserVersion', 'schemaVersion',
    ]);
    expect(payload.hasHeader).toBe(true);
    expect(payload.columns.map(column => column.role)).toEqual([
        'unknown', 'unknown', 'unknown', 'unknown', 'balance',
    ]);
    for (const column of payload.columns) {
        expect(column.x).toBeGreaterThanOrEqual(0);
        expect(column.right).toBeLessThanOrEqual(10_000);
        expect(column.right).toBeGreaterThanOrEqual(column.x);
    }

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(/Booked|Transfer Text|Movement|Returned|1234567890|Customer payment|800\.00/);
    expect(describeSavedMapping(payload)).toBe(
        '5 columns · Header row · Day-first dates · Separate debit and credit columns · Description · Running balance',
    );
});

test('applies a saved mapping automatically and tolerates small horizontal shifts', () => {
    const draftOne = inspectGenericStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['02/03/2026', 'Customer payment', '', '800.00', '1,800.00']),
        ...line(1, 660, ['02/04/2026', 'Service fee', '40.00', '', '1,760.00']),
    ]], [600]);
    const saved = asSavedMapping('map-1', draftOne, 0, {
        mode: 'separate',
        dateOrder: 'month-first',
        date: 0,
        description: 1,
        debit: 2,
        credit: 3,
        balance: 4,
    });

    // Small +14pt shift (~2.3% on 600pt page) matches cleanly.
    const draftShifted = inspectGenericStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total'], 14),
        ...line(1, 680, ['03/01/2026', 'Invoice payout', '', '500.00', '2,260.00'], 14),
        ...line(1, 660, ['03/02/2026', 'Bank charge', '20.00', '', '2,240.00'], 14),
    ]], [600]);
    const matched = matchSavedMappings(draftShifted, [saved]);
    expect(matched.status).toBe('matched');
    if (matched.status !== 'matched') throw new Error('Expected match');
    expect(matched.shifted).toBe(true);
    expect(matched.statement.reconciled).toBe(true);
    expect(matched.statement.rows.map(row => [row.amountDate, row.amountType, row.amount])).toEqual([
        ['2026-03-01', 'Credit', 500],
        ['2026-03-02', 'Debit', 20],
    ]);

    // Large +80pt shift (>4.5%) is rejected back to guided column matching.
    const draftLargeShift = inspectGenericStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total'], 80),
        ...line(1, 680, ['03/01/2026', 'Invoice payout', '', '500.00', '2,260.00'], 80),
    ]], [600]);
    expect(matchSavedMappings(draftLargeShift, [saved]).status).toBe('none');
});

test('rejects incompatible date order, swapped debit/credit reconciliation, foreign currency, and ambiguous matches', () => {
    const basePages = [[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['02/03/2026', 'Customer payment', '', '800.00', '1,800.00']),
        ...line(1, 660, ['02/04/2026', 'Service fee', '40.00', '', '1,760.00']),
    ]];
    const baseDraft = inspectGenericStatement(basePages, [600]);
    const saved = asSavedMapping('map-month', baseDraft, 0, {
        mode: 'separate',
        dateOrder: 'month-first',
        date: 0,
        description: 1,
        debit: 2,
        credit: 3,
        balance: 4,
    });

    // Day-first dates when mapping expects month-first.
    const dayFirstDraft = inspectGenericStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['23/02/2026', 'Customer payment', '', '800.00', '1,800.00']),
        ...line(1, 660, ['24/02/2026', 'Service fee', '40.00', '', '1,760.00']),
    ]], [600]);
    expect(matchSavedMappings(dayFirstDraft, [saved]).status).toBe('none');

    // Swapped debit/credit columns break running balance reconciliation.
    const swappedDraft = inspectGenericStatement([[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['02/03/2026', 'Customer payment', '800.00', '', '1,800.00']),
        ...line(1, 660, ['02/04/2026', 'Service fee', '', '40.00', '1,760.00']),
    ]], [600]);
    expect(matchSavedMappings(swappedDraft, [saved]).status).toBe('none');

    // Competing saved mappings on a balance-less table are reported as ambiguous.
    const noBalancePages = [[
        ...line(1, 730, ['Currency: INR']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'ColA', 'ColB']),
        ...line(1, 680, ['02/03/2026', 'Item 1', '100.00', '']),
        ...line(1, 660, ['02/04/2026', 'Item 2', '', '50.00']),
    ]];
    const noBalanceDraft = inspectGenericStatement(noBalancePages, [600]);
    const optionA = asSavedMapping('map-a', noBalanceDraft, 0, {
        mode: 'separate', dateOrder: 'month-first', date: 0, description: 1, debit: 2, credit: 3,
    });
    const optionB = asSavedMapping('map-b', noBalanceDraft, 0, {
        mode: 'separate', dateOrder: 'month-first', date: 0, description: 1, debit: 3, credit: 2,
    });
    expect(matchSavedMappings(noBalanceDraft, [optionA, optionB]).status).toBe('ambiguous');

    // Foreign currency statements never apply saved mappings.
    const foreignDraft = inspectGenericStatement([[
        ...line(1, 730, ['Currency: USD']),
        ...line(1, 700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 680, ['02/03/2026', 'Customer payment', '', '800.00', '1,800.00']),
        ...line(1, 660, ['02/04/2026', 'Service fee', '40.00', '', '1,760.00']),
    ]], [600]);
    expect(matchSavedMappings(foreignDraft, [saved]).status).toBe('none');
});

test('distinguishes missing reconciliation evidence from a failed printed total', () => {
    const page = [
        ...line(1, 700, ['Date', 'Memo', 'Debit', 'Credit']),
        ...line(1, 680, ['2026-01-01', 'Fee', '10.00', '']),
        ...line(1, 660, ['2026-01-02', 'Deposit', '', '100.00']),
    ];
    const draft = inspectGenericStatement([page], [600]);
    const saved = asSavedMapping('map-no-balance', draft, 0, draft.layouts[0].mapping);
    expect(matchSavedMappings(draft, [saved]).status).toBe('matched');

    const mismatched = inspectGenericStatement([[...page, ...line(1, 620, ['Total deposits: 90.00'])]], [600]);
    expect(matchSavedMappings(mismatched, [saved]).status).toBe('none');
});
