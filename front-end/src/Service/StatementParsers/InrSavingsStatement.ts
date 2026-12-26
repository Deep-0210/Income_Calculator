import { ParsedStatement, PositionedText, StatementParser } from '../../Components/Types/StatementImport';
import { scanValueNeedsReview } from './ScanLayout';
import { datePattern, display, groupLines, isoDate, lineText, money, statementMetadata } from './StatementText';

const right = (item: PositionedText) => item.x + item.width;
const center = (item: PositionedText) => item.x + item.width / 2;
const midpoint = (left: number, right: number) => (left + right) / 2;
const headerText = (item: PositionedText) => display(item.text).toLowerCase();

function readHeader(page: PositionedText[]) {
    for (const line of groupLines(page)) {
        const date = line.items.find(item => /^date$/.test(headerText(item)));
        const remarks = line.items.find(item => /^remarks$/.test(headerText(item)));
        const balance = line.items.find(item => /^balance(?:\s*\([^)]*\)?)?$/.test(headerText(item)));
        if (!date || !remarks || !balance) continue;

        const above = page.filter(item => item.y > line.y + 2 && item.y < line.y + 20);
        const below = page.filter(item => item.y < line.y - 2 && item.y > line.y - 20);
        const transaction = above.find(item => /^transaction$/.test(headerText(item)));
        const debit = above.find(item => /^debit$/.test(headerText(item)));
        const credit = above.find(item => /^credit$/.test(headerText(item)));
        if (!transaction || !debit || !credit) continue;
        if (!(date.x < transaction.x && transaction.x < remarks.x && remarks.x < debit.x && debit.x < credit.x && credit.x < balance.x)) continue;

        const id = below.find(item => /^id$/.test(headerText(item)) && Math.abs(center(item) - center(transaction)) < transaction.width);
        const amountLabel = (item: PositionedText) => /^amount(?:\s*\([^)]*\)?)?$/.test(headerText(item));
        const debitAmount = below.find(item => amountLabel(item) && Math.abs(center(item) - center(debit)) < debit.width);
        const creditAmount = below.find(item => amountLabel(item) && Math.abs(center(item) - center(credit)) < credit.width);
        if (!id || !debitAmount || !creditAmount) continue;

        return {
            bottom: Math.min(id.y, debitAmount.y, creditAmount.y),
            referenceStart: midpoint(center(date), center(transaction)),
            remarksStart: right(transaction) + 2,
            moneyStart: center(debit),
            debitEnd: midpoint(center(debit), center(credit)),
            creditEnd: midpoint(center(credit), center(balance)),
        };
    }
}

function textOf(items: PositionedText[]) {
    return display(items.map(item => item.text).join(' '));
}

function transactionAmounts(debitText: string, creditText: string) {
    const blank = (value: string) => !value || /^[-–—]+$/u.test(value) || /^0+(?:\.00?)?$/.test(value);
    const debit = blank(debitText) ? undefined : money(debitText, 'Debit');
    const credit = blank(creditText) ? undefined : money(creditText, 'Credit');
    const valid = blank(debitText) !== blank(creditText) && (debit ?? credit ?? 0) > 0;
    return { debit, credit, valid };
}

interface BalanceCheck {
    page: number;
    sourceRowId: string;
    date: string;
    balance?: number;
    delta?: number;
}

function reconcile(result: Omit<ParsedStatement, 'statementHash'>, balances: BalanceCheck[]) {
    const dated = balances.filter(entry => entry.date);
    const descending = dated.length > 1 && dated[0].date > dated[dated.length - 1].date;
    const ordered = descending ? [...balances].reverse() : balances;
    let compared = 0;
    for (let index = 1; index < ordered.length; index++) {
        const previous = ordered[index - 1];
        const current = ordered[index];
        if (previous.balance === undefined || current.balance === undefined || current.delta === undefined) continue;
        compared++;
        if (previous.balance + current.delta !== current.balance) {
            result.issues.push({ page: current.page, sourceRowId: current.sourceRowId, reconciliation: true, message: 'This transaction does not match the change in the running balance.' });
        }
    }
    if (!compared) result.issues.push({ page: balances[0]?.page ?? 1, reconciliation: true, reconciliationUnavailable: true, message: 'Running balances could not be verified automatically.' });
    result.reconciled = compared > 0 && result.issues.length === 0;
}

export const inrSavingsStatement: StatementParser = {
    supports: pages => pages.some(page => readHeader(page) !== undefined),
    parse(pages) {
        const lines = pages.flatMap(page => groupLines(page).map(lineText));
        const { metadata, redact } = statementMetadata(lines);
        const result: Omit<ParsedStatement, 'statementHash'> = {
            ...metadata, parserId: 'inr-savings-statement', parserVersion: '1', rows: [], issues: [], evidence: {}, reconciled: false,
        };
        const balances: BalanceCheck[] = [];
        for (const [index, items] of pages.entries()) {
            const page = index + 1;
            const header = readHeader(items);
            if (!header) {
                result.issues.push({ page, pageReview: true, message: 'The transaction table on this page could not be read.' });
                continue;
            }

            // The PDF paints the date and ID before the remarks, including wrapped lines,
            // even when a remarks line is visibly above the date's baseline.
            const body = items.filter(item => item.y < header.bottom - 2);
            const starts = body.flatMap((item, position) => center(item) < header.referenceStart && datePattern.test(item.text.trim()) ? [position] : []);
            for (const [ordinal, start] of starts.entries()) {
                const row = body.slice(start + 1, starts[ordinal + 1]);
                const sourceRowId = body[start].locator ?? `p${page}-r${ordinal + 1}`;
                const amountDate = isoDate(body[start].text.trim());
                const numeric = row.filter(item => right(item) >= header.moneyStart && item.y >= body[start].y - 2 && item.y <= body[start].y + 2);
                const debitText = textOf(numeric.filter(item => right(item) < header.debitEnd));
                const creditText = textOf(numeric.filter(item => right(item) >= header.debitEnd && right(item) < header.creditEnd));
                const balance = money(textOf(numeric.filter(item => right(item) >= header.creditEnd)), 'balance');
                const { debit, credit, valid } = transactionAmounts(debitText, creditText);
                const description = textOf(row.filter(item => item.x >= header.remarksStart && right(item) < header.moneyStart));
                const reference = textOf(row.filter(item => center(item) >= header.referenceStart && right(item) < header.remarksStart));
                if (!amountDate || !valid || balance === undefined) {
                    const message = !amountDate ? 'This row has an unreadable transaction date.'
                        : !valid ? 'This row has an invalid or ambiguous debit or credit amount.'
                        : 'This row has an unreadable running balance.';
                    result.issues.push({ page, sourceRowId, message });
                }
                if (scanValueNeedsReview([body[start], ...numeric])) {
                    result.issues.push({ page, sourceRowId, blocksRow: true, message: 'Check the scanned date and amounts against the source page, then save the row.' });
                }
                result.rows.push({
                    sourceRowId, amountDate, description: redact(description), reference: redact(reference) || undefined,
                    amountType: debit === undefined ? 'Credit' : 'Debit', amount: valid ? (debit ?? credit ?? 0) / 100 : 0,
                });
                result.evidence![sourceRowId] = { position: body[start].position, runningPaise: balance };
                balances.push({ page, sourceRowId, date: amountDate, balance, delta: valid ? (credit ?? 0) - (debit ?? 0) : undefined });
            }
            if (!starts.length) result.issues.push({ page, pageReview: true, message: 'No dated transactions could be read on this page.' });
        }
        reconcile(result, balances);
        return result;
    },
};
