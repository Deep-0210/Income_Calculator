import { expect, test } from 'vitest';
import type { ParsedStatement, RecoveredRow, StatementPage } from '../../src/Components/Types/StatementImport';
import { combineRecoveredRows, reconcileReviewedRows, replaceMappedPages } from '../../src/Service/StatementReview';

const first = { sourceRowId: 'p1-r1', amountDate: '2026-12-01', description: 'Deposit', amountType: 'Credit', amount: 100 } as const;
const third = { sourceRowId: 'p3-r1', amountDate: '2026-12-03', description: 'Fee', amountType: 'Debit', amount: 10 } as const;
const recovered: RecoveredRow = {
    row: { sourceRowId: 'p2-m2100-950', amountDate: '2026-12-02', description: 'Payment', amountType: 'Debit', amount: 20 },
    position: { x: 950, y: 2100 },
};
const pages: StatementPage[] = [1, 2, 3].map(page => ({
    page, rotation: 0, status: page === 2 ? 'needs-review' : 'read', source: 'native',
}));
const parsed: ParsedStatement = {
    statementHash: 'a'.repeat(64), parserId: 'hdfc-text', parserVersion: '1', detectedCurrency: 'INR',
    openingBalancePaise: 100_000, closingBalancePaise: 107_000, declaredDebitPaise: 3_000,
    rows: [first, third], reconciled: false,
    evidence: {
        [first.sourceRowId]: { runningPaise: 110_000 },
        [third.sourceRowId]: { runningPaise: 107_000 },
        'p2-r1': { position: recovered.position },
    },
    issues: [
        { page: 2, pageReview: true, message: 'Page needs review.' },
        { page: 2, sourceRowId: 'p2-r1', message: 'Unreadable date.' },
        { page: 3, reconciliation: true, message: 'Original balance mismatch.' },
    ],
};

test('places a recovered row between source pages and verifies balances across it', () => {
    const review = combineRecoveredRows(parsed, [recovered], pages, new Set([2]));
    expect(review.rows.map(row => row.sourceRowId)).toEqual([first.sourceRowId, recovered.row.sourceRowId, third.sourceRowId]);
    expect(review.issues).toEqual([]);
    expect(review.reconciled).toBe(true);
    const edited = review.rows.map(row => row === recovered.row ? { ...row, amount: 19.5 } : row);
    const updated = reconcileReviewedRows(review, edited, []);
    expect(updated.reconciled).toBe(false);
    expect(updated.issues.map(issue => issue.message)).toEqual(expect.arrayContaining([
        expect.stringMatching(/running balance.*0\.50/), expect.stringMatching(/closing balance.*0\.50/),
    ]));
});

test('preserves a recovered row identity when recognition later reads the same line', () => {
    const retry = { ...recovered.row, sourceRowId: 'p2-o2120-940', amount: 19 };
    const other = { ...recovered.row, sourceRowId: 'p2-o2400-940' };
    const original = {
        ...parsed, rows: [first, retry, other, third],
        evidence: { ...parsed.evidence, [retry.sourceRowId]: { position: { x: 940, y: 2120 } }, [other.sourceRowId]: { position: { x: 940, y: 2400 } } },
    };
    const review = combineRecoveredRows(original, [recovered], pages, new Set([2]));
    expect(review.rows.map(row => row.sourceRowId)).toEqual([first.sourceRowId, recovered.row.sourceRowId, other.sourceRowId, third.sourceRowId]);
    expect(review.issues).toEqual(expect.arrayContaining([expect.objectContaining({
        sourceRowId: recovered.row.sourceRowId, message: expect.stringMatching(/differ from the extracted/),
    })]));
    const excluded = pages.map(page => page.page === 2 ? { ...page, status: 'excluded' as const } : page);
    expect(combineRecoveredRows(original, [recovered], excluded, new Set()).rows).toEqual([first, third]);
});

test('replaces only the marked page and still reconciles the other pages', () => {
    const mapped = {
        ...parsed,
        rows: [recovered.row],
        evidence: { [recovered.row.sourceRowId]: { position: recovered.position } },
        issues: [],
    };
    const review = replaceMappedPages(parsed, new Map([[2, mapped]]), pages);
    expect(review.rows.map(row => row.sourceRowId)).toEqual([first.sourceRowId, recovered.row.sourceRowId, third.sourceRowId]);
    expect(review.reconciled).toBe(true);
    const pending = replaceMappedPages(parsed, new Map([[2, undefined]]), pages);
    expect(pending.rows).toEqual([first, third]);
    expect(pending.issues.some(issue => issue.page === 2 && issue.pageReview)).toBe(true);
});
