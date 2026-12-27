import type { ParsedStatement, RecoveredRow, StatementPage, StatementRow } from '../Components/Types/StatementImport';
import { DEFAULT_CURRENCY, formatMoney, fromMinorUnits, toMinorUnits } from '../Utils/currency';
import { displayPosition, sameSourceLine, sourceRowPosition } from './StatementPageGeometry';

export const rowPage = (sourceRowId: string) => Number(/^p(\d+)-/.exec(sourceRowId)?.[1]);

export function automaticImportProblem(
    extraction: { pages: readonly Pick<StatementPage, 'page' | 'status'>[]; error?: string },
    statement: Omit<ParsedStatement, 'statementHash'> | undefined,
    bankName: string,
) {
    if (!statement?.rows.length) return extraction.error ?? 'Could not read this statement format. Try a PDF downloaded directly from your bank.';
    const bankDigits = /(?:ending\s+(?:in\s+)?|\baccount\s+|[x*]{2,}\s*)(\d{4})\b/i.exec(bankName)?.[1];
    if (bankDigits && statement.maskedAccountHint && bankDigits !== statement.maskedAccountHint) {
        return 'This PDF appears to belong to a different account. Check the selected bank account.';
    }
    const issue = statement.issues.find(entry => !entry.reconciliationUnavailable);
    const readPages = new Set(statement.rows.map(row => rowPage(row.sourceRowId)));
    const unread = extraction.pages.find(page => page.status !== 'no-transactions' && !readPages.has(page.page));
    const page = unread?.page ?? issue?.page;
    if (page !== undefined) {
        const detail = !unread && issue?.reconciliation
            ? 'The extracted amounts do not match the printed balances or totals.'
            : 'Some transactions could not be read reliably.';
        return `Could not import page ${page}. ${detail} Try a clearer PDF downloaded from your bank.`;
    }
    if (statement.rows.some(row => !row.amountDate || row.amount <= 0)) {
        return 'Some dates or amounts could not be read. Try a clearer PDF downloaded from your bank.';
    }
}

export function reconcileReviewedRows<T extends Omit<ParsedStatement, 'statementHash'>>(statement: T, rows: StatementRow[], excludedPages: number[]): T {
    const currency = statement.currency ?? DEFAULT_CURRENCY;
    const amountMinor = (row: StatementRow) => toMinorUnits(row.amount, currency);
    const movement = (row: StatementRow) => amountMinor(row) * (row.amountType === 'Debit' ? -1 : 1);
    const issues = statement.issues.filter(issue => !issue.reconciliation);
    const dated = rows.filter(row => row.amountDate);
    const firstDate = dated[0]?.amountDate;
    const lastDate = dated.at(-1)?.amountDate;
    const newestFirst = Boolean(firstDate && lastDate && firstDate > lastDate);
    const reversed = [...rows].reverse();
    const lastPage = Math.max(1, ...excludedPages, ...rows.map(row => rowPage(row.sourceRowId)));

    function checkBalances(ordered: StatementRow[], startPage: number) {
        let expected = statement.openingBalancePaise;
        let priorPage = startPage;
        const checks: { row: StatementRow; difference: number }[] = [];
        for (const row of ordered) {
            const page = rowPage(row.sourceRowId);
            const running = statement.evidence?.[row.sourceRowId]?.runningPaise;
            if (excludedPages.some(excluded => excluded >= Math.min(page, priorPage) && excluded <= Math.max(page, priorPage))) {
                expected = undefined;
            }
            priorPage = page;
            if (!row.amountDate || row.amount <= 0) {
                expected = running;
                continue;
            }
            if (expected !== undefined) expected += movement(row);
            if (running !== undefined) {
                if (expected !== undefined) checks.push({ row, difference: expected - running });
                expected = running;
            }
        }
        return checks;
    }

    let runningChecks = newestFirst ? checkBalances(reversed, lastPage) : checkBalances(rows, 1);
    if (firstDate === lastDate && runningChecks.some(check => check.difference !== 0)) {
        const alternate = checkBalances(reversed, lastPage);
        if (alternate.length && alternate.every(check => check.difference === 0)) runningChecks = alternate;
    }
    let comparisons = 0;

    function compare(page: number, message: string, difference: number, sourceRowId?: string) {
        comparisons++;
        if (difference) issues.push({
            page, sourceRowId, reconciliation: true,
            message: `${message} by ${formatMoney(fromMinorUnits(Math.abs(difference), currency), currency, false)}.`,
        });
    }

    for (const { row, difference } of runningChecks) {
        compare(rowPage(row.sourceRowId), 'Calculated running balance differs from the statement', difference, row.sourceRowId);
    }

    const credits = rows.reduce((sum, row) => sum + (row.amountType === 'Credit' ? amountMinor(row) : 0), 0);
    const debits = rows.reduce((sum, row) => sum + (row.amountType === 'Debit' ? amountMinor(row) : 0), 0);
    if (statement.declaredCreditPaise !== undefined) compare(lastPage, 'Total deposits differ from the statement', credits - statement.declaredCreditPaise);
    if (statement.declaredDebitPaise !== undefined) compare(lastPage, 'Total withdrawals differ from the statement', debits - statement.declaredDebitPaise);
    if (statement.openingBalancePaise !== undefined && statement.closingBalancePaise !== undefined) {
        compare(lastPage, 'Calculated closing balance differs from the statement', statement.openingBalancePaise + credits - debits - statement.closingBalancePaise);
    }
    if (!comparisons) issues.push({
        page: lastPage, reconciliation: true, reconciliationUnavailable: true,
        message: 'Running balances and statement totals were unavailable to verify these rows. Check the amounts and directions against the PDF.',
    });
    return { ...statement, rows, issues, reconciled: comparisons > 0 && issues.length === 0 };
}

export function replaceMappedPages(
    statement: ParsedStatement,
    mapped: ReadonlyMap<number, Omit<ParsedStatement, 'statementHash'> | undefined>,
    pages: StatementPage[],
) {
    if (!mapped.size) return statement;
    const excluded = pages.filter(page => page.status === 'excluded').map(page => page.page);
    const retained = statement.rows.filter(row => !mapped.has(rowPage(row.sourceRowId)) && !excluded.includes(rowPage(row.sourceRowId)));
    const issues = statement.issues.filter(issue => !mapped.has(issue.page) && !excluded.includes(issue.page));
    const evidence = Object.fromEntries(Object.entries(statement.evidence ?? {}).filter(([id]) => !mapped.has(rowPage(id))));
    const rows = [...retained];
    for (const [page, parsed] of mapped) {
        if (excluded.includes(page)) continue;
        if (parsed) {
            rows.push(...parsed.rows);
            issues.push(...parsed.issues);
            Object.assign(evidence, parsed.evidence);
        } else {
            issues.push({ page, pageReview: true, message: 'Check the marked area and map the columns on this page again.' });
        }
    }
    rows.sort((a, b) => rowPage(a.sourceRowId) - rowPage(b.sourceRowId));
    const dates = rows.map(row => row.amountDate).filter(Boolean);
    const from = [...dates, statement.statementFrom ?? ''].filter(Boolean).sort()[0];
    const to = [...dates, statement.statementTo ?? ''].filter(Boolean).sort().at(-1);
    return reconcileReviewedRows({
        ...statement, parserId: 'generic-text-statement', evidence, issues, statementFrom: from, statementTo: to,
    }, rows, excluded);
}

export function combineRecoveredRows(
    parsed: ParsedStatement,
    recovered: RecoveredRow[],
    pages: StatementPage[],
    reviewedPages: ReadonlySet<number>,
): ParsedStatement {
    const excluded = pages.filter(page => page.status === 'excluded').map(page => page.page);
    const currency = parsed.currency ?? DEFAULT_CURRENCY;
    const active = recovered.filter(({ row }) => !excluded.includes(rowPage(row.sourceRowId)));
    if (!active.length && !reviewedPages.size && !excluded.length) return parsed;

    const evidence = { ...parsed.evidence };
    const issues = parsed.issues.filter(issue => !excluded.includes(issue.page) && !(issue.pageReview && reviewedPages.has(issue.page)));
    const replacements = new Set<string>();
    const replacedIssues = new Set<string>();
    const parsedIds = new Set(parsed.rows.map(row => row.sourceRowId));
    for (const entry of active) {
        const id = entry.row.sourceRowId;
        const page = rowPage(id);
        const rotation = pages.find(item => item.page === page)?.rotation ?? 0;
        const overlaps = parsed.rows.filter(row => {
            if (rowPage(row.sourceRowId) !== page) return false;
            const position = evidence[row.sourceRowId]?.position ?? sourceRowPosition(row.sourceRowId);
            return position && sameSourceLine(position, entry.position, rotation);
        });
        const matched = overlaps.length === 1 ? overlaps[0] : undefined;
        evidence[id] = {
            position: entry.position,
            runningPaise: entry.runningPaise ?? (matched && evidence[matched.sourceRowId]?.runningPaise),
        };
        for (const issue of issues) {
            if (issue.page !== page || !issue.sourceRowId || parsedIds.has(issue.sourceRowId)) continue;
            const unreadable = parsed.evidence?.[issue.sourceRowId]?.position;
            if (unreadable && sameSourceLine(unreadable, entry.position, rotation)) replacedIssues.add(issue.sourceRowId);
        }
        if (matched) {
            replacements.add(matched.sourceRowId);
            if (matched.amountDate !== entry.row.amountDate
                || toMinorUnits(matched.amount, currency) !== toMinorUnits(entry.row.amount, currency)
                || matched.amountType !== entry.row.amountType) {
                issues.push({ page, sourceRowId: id, message: 'The recovered values differ from the extracted values on this line. Check the PDF before saving.' });
            }
        }
    }

    const rows = [
        ...parsed.rows.filter(row => !replacements.has(row.sourceRowId) && !excluded.includes(rowPage(row.sourceRowId))),
        ...active.map(entry => entry.row),
    ];
    const pageOrder = (row: StatementRow) => {
        const page = rowPage(row.sourceRowId);
        const position = evidence[row.sourceRowId]?.position;
        return position ? displayPosition(position, pages.find(item => item.page === page)?.rotation ?? 0).y : 10_001;
    };
    rows.sort((a, b) => rowPage(a.sourceRowId) - rowPage(b.sourceRowId) || pageOrder(a) - pageOrder(b));
    const dates = rows.map(row => row.amountDate).filter(Boolean).sort();
    return reconcileReviewedRows({
        ...parsed,
        evidence,
        statementFrom: [parsed.statementFrom, dates[0]].filter(Boolean).sort()[0],
        statementTo: [parsed.statementTo, dates.at(-1)].filter(Boolean).sort().at(-1),
        issues: issues.filter(issue => !issue.sourceRowId || (!replacements.has(issue.sourceRowId) && !replacedIssues.has(issue.sourceRowId))),
    }, rows, excluded);
}
