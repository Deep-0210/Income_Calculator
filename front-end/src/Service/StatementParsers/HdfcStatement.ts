import { ParsedStatement, PositionedText, StatementParser, StatementRow } from '../../Components/Types/StatementImport';
import { display, groupLines, isoDate, Line, lineText, money, parseMoneyParts, statementMetadata } from './StatementText';
import { scanValueNeedsReview } from './ScanLayout';

const columns = [
    /^date$/,
    /^(?:narration|description|particulars)$/,
    /^(?:(?:chq\.?\s*\/\s*)?(?:ref\.?|reference)(?:\s*(?:no\.?|number))?)$/,
    /^(?:value\s+(?:date|dt\.?))$/,
    /^(?:withdrawals?|debits?)(?:\s+(?:amt\.?|amount))?$/,
    /^(?:deposits?|credits?)(?:\s+(?:amt\.?|amount))?$/,
    /^(?:(?:running|closing)\s+)?balance$/,
] as const;

interface HdfcHeader {
    date: number;
    narration: number;
    narrationStart: number;
    reference?: number;
    valueDate?: number;
    debit: number;
    credit: number;
    balance: number;
}

function tableHeader(line: Line): HdfcHeader | undefined {
    const matches = columns.map(regex => line.items.find(item => regex.test(display(item.text).toLowerCase())));
    const [dateItem, narrationItem, referenceItem, valueDateItem, debitItem, creditItem, balanceItem] = matches;
    if (!dateItem || !narrationItem || !debitItem || !creditItem || !balanceItem) return;
    const date = dateItem.x;
    const narration = narrationItem.x;
    const reference = referenceItem?.x;
    const valueDate = valueDateItem?.x;
    const debit = debitItem.x;
    const credit = creditItem.x;
    const balance = balanceItem.x;
    if (!(date < narration && narration < debit && debit < credit && credit < balance)) return;
    return {
        date,
        narration,
        narrationStart: Math.min(narration, dateItem.x + dateItem.width + 12),
        reference,
        valueDate,
        debit,
        credit,
        balance,
    };
}

function cell(line: Line, from: number, to = Infinity, pad = 3) {
    return display(line.items.filter(item => item.x >= from - pad && item.x < to - pad).map(item => item.text).join(' '));
}

function footerAmount(line: string, label: RegExp) {
    const match = label.exec(line);
    if (!match) return;
    const value = line.slice(match.index + match[0].length).replace(/^\s*[:=]\s*/, '').trim();
    return money(value, 'balance');
}

function nearestValue(headerItem: PositionedText, valueLine: Line) {
    const headerCenter = headerItem.x + headerItem.width / 2;
    let best: PositionedText | undefined;
    let bestDistance = 80;
    for (const candidate of valueLine.items) {
        const distance = Math.abs((candidate.x + candidate.width / 2) - headerCenter);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = candidate;
        }
    }
    return best ? money(display(best.text), 'balance') : undefined;
}

function extractSummaryTableTotals(grouped: Line[][], result: Omit<ParsedStatement, 'statementHash'>) {
    for (const page of grouped) {
        for (let index = 0; index + 1 < page.length; index++) {
            const headerLine = page[index];
            const openingHeader = headerLine.items.find(item => /^opening\s+balance$/i.test(display(item.text)));
            const debitsHeader = headerLine.items.find(item => /^debits?$/i.test(display(item.text)));
            const creditsHeader = headerLine.items.find(item => /^credits?$/i.test(display(item.text)));
            const closingHeader = headerLine.items.find(item => /^closing\s+bal(?:ance)?$/i.test(display(item.text)));
            const hitCount = [openingHeader, debitsHeader, creditsHeader, closingHeader].filter(Boolean).length;
            if (hitCount < 2) continue;
            const valueLine = page[index + 1];
            if (openingHeader) result.openingBalancePaise ??= nearestValue(openingHeader, valueLine);
            if (debitsHeader) result.declaredDebitPaise ??= nearestValue(debitsHeader, valueLine);
            if (creditsHeader) result.declaredCreditPaise ??= nearestValue(creditsHeader, valueLine);
            if (closingHeader) result.closingBalancePaise ??= nearestValue(closingHeader, valueLine);
        }
    }
}

function rupees(paise: number) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Math.abs(paise) / 100);
}

const pageEnvelopeDelimiter = /^(?:statement\s+of\s+account|from\s*[:=-]\s*\d{1,2}[/-]\d)/i;
const skipBoilerplate = /^(?:opening balance|closing balance|total\s+(?:withdrawals?|deposits?|debits?|credits?)|balance [bc]\/f|page\s*(?:no\.?)?\s*[:.]?\s*\d|statement\s+summary\b|terms and conditions|end of statement|hdfc\s+bank\s+limited\b|generated\s+on\b|this\s+is\s+a\s+computer\s+generated|not\s+require\s+signature|\*\s*closing\s+balance\s+includes|contents\s+of\s+this\s+statement|state\s+account\s+branch\s+gstn|hdfc\s+bank\s+gstin|registered\s+office\s+address)\b/i;
const stopTableMarker = /^(?:closing balance|statement summary|terms and conditions|end of statement)\b/i;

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
        extractSummaryTableTotals(grouped, result);

        let running = result.openingBalancePaise;
        let columnDebitPaise = 0;
        let columnCreditPaise = 0;
        let expectedHeader: HdfcHeader | undefined;
        let previous: StatementRow | undefined;
        for (const [index, page] of grouped.entries()) {
            const pageHasHeader = page.some(tableHeader);
            const hasEnvelopeDelimiter = !pageHasHeader && page.some(line => pageEnvelopeDelimiter.test(lineText(line)));
            let waitingForEnvelopeEnd = hasEnvelopeDelimiter;
            let header = pageHasHeader ? undefined : expectedHeader;
            let ordinal = 0;
            for (const line of page) {
                const label = lineText(line);
                const found = tableHeader(line);
                if (found) {
                    header = found;
                    expectedHeader = found;
                    waitingForEnvelopeEnd = false;
                    previous = undefined;
                    continue;
                }
                if (waitingForEnvelopeEnd) {
                    if (pageEnvelopeDelimiter.test(label)) waitingForEnvelopeEnd = false;
                    continue;
                }
                if (!header) continue;
                if (skipBoilerplate.test(label)) {
                    if (stopTableMarker.test(label)) {
                        header = undefined;
                        previous = undefined;
                    }
                    continue;
                }

                const narrationEnd = header.reference ?? header.valueDate ?? header.debit;
                const moneyPad = 6;
                const leftItems = line.items.filter(item => item.x < narrationEnd - 3);
                const strictDateToken = /^\d{1,2}[/-]\d{1,2}[/-](?:\d{2}|\d{4})$/;
                const firstDateItem = leftItems.find(item => {
                    const token = display(item.text);
                    if (item.x < header!.narration && strictDateToken.test(token)) return true;
                    return item.x < header!.narrationStart - 1 && /^\d{1,2}[/-]\d/.test(token);
                });
                let date = '';
                let narration = '';
                if (firstDateItem) {
                    date = display(firstDateItem.text);
                    const dateRight = firstDateItem.x + firstDateItem.width + 1;
                    header.narrationStart = Math.min(header.narrationStart, dateRight);
                    narration = display(leftItems.filter(item => item !== firstDateItem && item.x >= dateRight - 1).map(item => item.text).join(' '));
                } else {
                    date = cell(line, Math.min(header.date, 0), header.narrationStart);
                    narration = cell(line, header.narrationStart, narrationEnd);
                }

                const debitText = cell(line, header.debit, header.credit, moneyPad);
                const creditText = cell(line, header.credit, header.balance, moneyPad);
                const balanceText = cell(line, header.balance, Infinity, moneyPad);
                const looksDated = /^\d{1,2}[/-]\d/.test(date);
                if (!looksDated && !debitText && !creditText && !balanceText) {
                    const extraNarration = leftItems.length && !date ? display(leftItems.map(item => item.text).join(' ')) : narration;
                    if (previous && extraNarration) previous.description = redact(display(`${previous.description} ${extraNarration}`));
                    continue;
                }
                ordinal++;
                const dateItem = firstDateItem ?? leftItems.find(item => item.x < header!.narrationStart - 1);
                const sourceRowId = dateItem?.locator ?? `p${index + 1}-r${ordinal}`;
                const amountDate = isoDate(date);
                const blank = (text: string) => !text || /^[-–—]+$/u.test(text) || /^0+(?:\.00?)?$/.test(text);
                const rawDebit = blank(debitText) || parseMoneyParts(debitText)?.markedDirection === 'Credit'
                    ? undefined
                    : money(debitText, 'balance');
                const rawCredit = blank(creditText) || parseMoneyParts(creditText)?.markedDirection === 'Debit'
                    ? undefined
                    : money(creditText, 'balance');
                const debit = rawDebit !== undefined && rawDebit > 0 ? rawDebit
                    : rawCredit !== undefined && rawCredit < 0 ? -rawCredit : undefined;
                const credit = rawCredit !== undefined && rawCredit > 0 ? rawCredit
                    : rawDebit !== undefined && rawDebit < 0 ? -rawDebit : undefined;
                const validAmount = blank(debitText) !== blank(creditText) && (debit ?? credit ?? 0) > 0;
                const balance = money(balanceText, 'balance');
                result.evidence![sourceRowId] = { position: dateItem?.position, runningPaise: balance };
                previous = undefined;
                const referenceEnd = header.valueDate ?? header.debit;
                const reference = header.reference === undefined ? undefined : redact(cell(line, header.reference, referenceEnd, 4)) || undefined;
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
                if (validAmount) {
                    if (rawDebit !== undefined) columnDebitPaise += rawDebit;
                    if (rawCredit !== undefined) columnCreditPaise += rawCredit;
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
        compare('Extracted deposits', columnCreditPaise, result.declaredCreditPaise);
        compare('Extracted withdrawals', columnDebitPaise, result.declaredDebitPaise);
        if (result.openingBalancePaise !== undefined) compare('Calculated closing totals', result.openingBalancePaise + credits - debits, result.closingBalancePaise);
        if (!comparisons) result.issues.push({ page, reconciliation: true, reconciliationUnavailable: true, message: 'Statement totals could not be verified automatically.' });
        result.reconciled = comparisons > 0 && result.issues.length === 0;
        return result;
    },
};
