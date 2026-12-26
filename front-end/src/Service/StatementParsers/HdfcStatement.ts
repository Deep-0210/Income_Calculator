import { ParsedStatement, StatementParser, StatementRow } from '../../Components/Types/StatementImport';
import { display, groupLines, isoDate, Line, lineText, money, statementMetadata } from './StatementText';
import { scanValueNeedsReview } from './ScanLayout';

const columns = [
    /^date$/,
    /^(?:narration|description|particulars)$/,
    /^(?:(?:chq\.?\s*\/\s*)?(?:ref\.?|reference)(?:\s*(?:no\.?|number))?)$/,
    /^(?:value\s+dat(?:e)?)$/,
    /^(?:withdrawals?|debits?)(?:\s+(?:amt\.?|amount))?$/,
    /^(?:deposits?|credits?)(?:\s+(?:amt\.?|amount))?$/,
    /^(?:(?:running|closing)\s+)?balance$/,
] as const;

function tableHeader(line: Line) {
    const anchors = columns.map(regex => line.items.find(item => regex.test(display(item.text).toLowerCase()))?.x);
    const [date, narration, reference, valueDate, debit, credit, balance] = anchors;
    if (date === undefined || narration === undefined || debit === undefined || credit === undefined || balance === undefined) return;
    if (!(date < narration && narration < debit && debit < credit && credit < balance)) return;
    return { date, narration, reference, valueDate, debit, credit, balance };
}

function cell(line: Line, from: number, to = Infinity) {
    return display(line.items.filter(item => item.x >= from - 3 && item.x < to - 3).map(item => item.text).join(' '));
}

function footerAmount(line: string, label: RegExp) {
    const match = label.exec(line);
    if (!match) return;
    const value = line.slice(match.index + match[0].length).replace(/^\s*[:=]\s*/, '').trim();
    return money(value, 'balance');
}

function rupees(paise: number) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Math.abs(paise) / 100);
}

export const hdfcStatement: StatementParser = {
    supports(pages) {
        const lines = pages.flatMap(groupLines);
        return lines.some(line => /\bHDFC\b/i.test(lineText(line))) && lines.some(tableHeader);
    },
    parse(pages) {
        const grouped = pages.map(groupLines);
        const lines = grouped.flatMap(page => page.map(lineText));
        const { redact, metadata } = statementMetadata(lines);
        const result: Omit<ParsedStatement, 'statementHash'> = {
            ...metadata,
            parserId: 'hdfc-text', parserVersion: '1',
            rows: [], issues: [], evidence: {}, reconciled: false,
        };

        for (const line of lines) {
            result.openingBalancePaise ??= footerAmount(line, /^(?:opening balance|balance b\/f)\b/i);
            result.closingBalancePaise ??= footerAmount(line, /^(?:closing balance|balance c\/f)\b/i);
            result.declaredDebitPaise ??= footerAmount(line, /^total\s+(?:withdrawals?|debits?)\b/i);
            result.declaredCreditPaise ??= footerAmount(line, /^total\s+(?:deposits?|credits?)\b/i);
        }

        let running = result.openingBalancePaise;
        let expectedHeader: ReturnType<typeof tableHeader>;
        for (const [index, page] of grouped.entries()) {
            let header = page.some(tableHeader) ? undefined : expectedHeader;
            let previous: StatementRow | undefined;
            let ordinal = 0;
            for (const line of page) {
                const label = lineText(line);
                const found = tableHeader(line);
                if (found) {
                    header = found;
                    expectedHeader = found;
                    previous = undefined;
                    continue;
                }
                if (!header) continue;
                if (/^(?:opening balance|closing balance|total\s+(?:withdrawals?|deposits?|debits?|credits?)|balance [bc]\/f|page\s+\d|statement summary|terms and conditions|end of statement)\b/i.test(label)) {
                    previous = undefined;
                    if (/^(?:closing balance|statement summary|terms and conditions|end of statement)\b/i.test(label)) header = undefined;
                    continue;
                }
                const date = cell(line, header.date, header.narration);
                const narrationEnd = header.reference ?? header.valueDate ?? header.debit;
                const narration = cell(line, header.narration, narrationEnd);
                const debitText = cell(line, header.debit, header.credit);
                const creditText = cell(line, header.credit, header.balance);
                const balanceText = cell(line, header.balance);
                const looksDated = /^\d{1,2}[/-]\d/.test(date);
                if (!looksDated && !debitText && !creditText && !balanceText) {
                    if (previous && narration && !date) previous.description = redact(display(`${previous.description} ${narration}`));
                    continue;
                }
                ordinal++;
                const { date: dateStart, narration: narrationStart } = header;
                const dateItem = line.items.find(item => item.x >= dateStart - 3 && item.x < narrationStart - 3);
                const sourceRowId = dateItem?.locator ?? `p${index + 1}-r${ordinal}`;
                const amountDate = isoDate(date);
                const blank = (text: string) => !text || /^[-–—]+$/u.test(text) || /^0+(?:\.00?)?$/.test(text);
                const debit = blank(debitText) ? undefined : money(debitText, 'Debit');
                const credit = blank(creditText) ? undefined : money(creditText, 'Credit');
                const validAmount = blank(debitText) !== blank(creditText) && (debit ?? credit ?? 0) > 0;
                const balance = money(balanceText, 'balance');
                result.evidence![sourceRowId] = { position: dateItem?.position, runningPaise: balance };
                previous = undefined;
                const reference = header.reference === undefined ? undefined : redact(cell(line, header.reference, header.valueDate ?? header.debit)) || undefined;
                if (!validAmount || !amountDate) {
                    result.issues.push({
                        page: index + 1, sourceRowId, message: !amountDate ? 'This row has an unreadable transaction date.' : 'This row has an invalid or ambiguous withdrawal/deposit.',
                        sourceExcerpt: redact(label).slice(0, 180),
                    });
                }
                if (!looksDated) continue;
                if (scanValueNeedsReview(line.items)) {
                    result.issues.push({ page: index + 1, sourceRowId, blocksRow: true, message: 'Check the scanned date and amounts against the source page, then save the row.' });
                }
                const row: StatementRow = {
                    sourceRowId, amountDate, description: redact(narration), reference,
                    amountType: debit !== undefined ? 'Debit' : 'Credit', amount: validAmount ? (debit ?? credit ?? 0) / 100 : 0,
                };
                result.rows.push(row);
                previous = row;
                if (running !== undefined && validAmount && balance !== undefined && running + (credit ?? 0) - (debit ?? 0) !== balance) {
                    result.issues.push({ page: index + 1, sourceRowId, reconciliation: true, message: 'This transaction does not match the change in the running balance.' });
                }
                running = balance;
            }
            if (!page.length) result.issues.push({ page: index + 1, pageReview: true, message: 'This page contains no readable statement text.' });
        }

        const credits = result.rows.reduce((sum, row) => sum + (row.amountType === 'Credit' ? Math.round(row.amount * 100) : 0), 0);
        const debits = result.rows.reduce((sum, row) => sum + (row.amountType === 'Debit' ? Math.round(row.amount * 100) : 0), 0);
        const page = pages.length;
        let comparisons = 0;
        const compare = (label: string, calculated: number, expected?: number) => {
            if (expected === undefined) return;
            comparisons++;
            const difference = calculated - expected;
            if (difference) result.issues.push({ page, reconciliation: true, message: `${label} ${difference < 0 ? 'fall short by' : 'exceed the statement by'} ${rupees(difference)}.` });
        };
        compare('Extracted deposits', credits, result.declaredCreditPaise);
        compare('Extracted withdrawals', debits, result.declaredDebitPaise);
        if (result.openingBalancePaise !== undefined) compare('Calculated closing totals', result.openingBalancePaise + credits - debits, result.closingBalancePaise);
        if (!comparisons) result.issues.push({ page, reconciliation: true, reconciliationUnavailable: true, message: 'Statement totals could not be verified automatically.' });
        result.reconciled = comparisons > 0 && result.issues.length === 0;
        return result;
    },
};
