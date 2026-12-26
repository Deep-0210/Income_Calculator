import { ParsedStatement, StatementRow } from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, fromMinorUnits } from '../../Utils/currency';
import { looksLikeDate, parseDate } from './GenericStatementDates';
import { ColumnMapping, GenericStatementDraft, readLayoutRows } from './GenericStatementLayout';
import { display, money } from './StatementText';
import { scanValueNeedsReview } from './ScanLayout';

const blank = (value: string) => !value || /^[-–—]+$/u.test(value) || /^0+(?:[.,]0+)?$/.test(value);
const amountMarkerRegex = /^(?:[+$−-]?\s*([€£¥$])|(USD|EUR|GBP|AED|CAD|AUD|SGD|NZD|JPY|CHF|CNY|HKD|SAR|QAR|ZAR|BHD|OMR|KWD|INR)\s*[+-]?[\d.,])|\d\s*(USD|EUR|GBP|AED|CAD|AUD|SGD|NZD|JPY|CHF|CNY|HKD|SAR|QAR|ZAR|BHD|OMR|KWD|INR)$/i;
const directionOf = (value: string): StatementRow['amountType'] | undefined => {
    const label = value.toLowerCase().replace(/[^a-z]/g, '');
    if (/^(?:d|dr|debit|withdrawal|withdrawals|out|moneyout|paidout)$/.test(label)) return 'Debit';
    if (/^(?:c|cr|credit|deposit|deposits|in|moneyin|paidin)$/.test(label)) return 'Credit';
};

function detectCellCurrency(value: string): string | undefined {
    const match = amountMarkerRegex.exec(value.trim());
    if (!match) return undefined;
    if (match[1] === '$') return 'USD';
    if (match[1] === '€') return 'EUR';
    if (match[1] === '£') return 'GBP';
    if (match[1] === '¥') return 'JPY';
    return (match[2] ?? match[3])?.toUpperCase();
}

export function currencyMismatchMessage(detected: string, target: CurrencyCode): string {
    if (target === DEFAULT_CURRENCY) {
        return 'Only INR bank statements can be imported into an INR account.';
    }
    return `This statement uses ${detected}, which does not match the selected ${target} account.`;
}

function signedMoney(value: string, currency: CurrencyCode) {
    const input = value.replace(/−/g, '-').replace(/^\(\s*([\d.,]+)\s*\)$/, '-$1');
    return money(input, 'balance', currency);
}

export function mappingError(mapping: ColumnMapping) {
    if (mapping.date === undefined) return 'Choose a transaction date column.';
    if (!mapping.dateOrder) return 'Choose how numeric dates are written on your statement.';
    if (mapping.mode === 'separate' && mapping.debit === undefined && mapping.credit === undefined) return 'Choose a debit or credit column.';
    if (mapping.mode !== 'separate' && mapping.amount === undefined) return 'Choose a transaction amount column.';
    if (mapping.mode === 'typed' && mapping.direction === undefined) return 'Choose the column that marks rows as debit or credit.';
    const amounts = mapping.mode === 'separate' ? [mapping.debit, mapping.credit] : [mapping.amount, mapping.mode === 'typed' ? mapping.direction : undefined];
    const columns = [mapping.date, mapping.description, mapping.reference, mapping.balance, ...amounts].filter(value => value !== undefined);
    if (new Set(columns).size !== columns.length) return 'Use a different column for each field.';
    return '';
}

function transactionValue(cells: string[], mapping: ColumnMapping, currency: CurrencyCode) {
    const value = (column?: number) => column === undefined ? '' : cells[column] ?? '';
    if (mapping.mode === 'separate') {
        const debit = value(mapping.debit);
        const credit = value(mapping.credit);
        if (blank(debit) === blank(credit)) return;
        const amountType = blank(debit) ? 'Credit' : 'Debit';
        const minor = money((amountType === 'Credit' ? credit : debit).replace(/−/g, '-'), amountType, currency);
        if (minor && minor > 0) return { minor, amountType } as const;
        return;
    }
    const amount = value(mapping.amount);
    const minor = signedMoney(amount, currency);
    if (!minor) return;
    const amountType: StatementRow['amountType'] | undefined = mapping.mode === 'typed'
        ? directionOf(value(mapping.direction)) : minor < 0 ? 'Debit' : 'Credit';
    const indicator = /(?:^\s*[-−]|^\s*\([\d.,]+\)\s*$|\(?\s*Dr\s*\)?\s*$)/i.test(amount) ? 'Debit'
        : /(?:^\s*\+|\(?\s*Cr\s*\)?\s*$)/i.test(amount) ? 'Credit' : undefined;
    if (!amountType || (indicator && indicator !== amountType)) return;
    return { minor: Math.abs(minor), amountType };
}

export function parseGenericStatement(
    draft: GenericStatementDraft,
    layoutIndex: number,
    mapping: ColumnMapping,
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
) {
    const error = mappingError(mapping);
    if (error) throw new Error(error);
    const detected = draft.headerCurrency ?? draft.metadata.detectedCurrency;
    if (detected && detected !== targetCurrency) {
        throw new Error(currencyMismatchMessage(detected, targetCurrency));
    }

    const tableRows = readLayoutRows(draft, layoutIndex);
    const result: Omit<ParsedStatement, 'statementHash'> = {
        currency: targetCurrency,
        detectedCurrency: draft.metadata.detectedCurrency ?? (draft.headerCurrency ?? null),
        maskedAccountHint: draft.metadata.maskedAccountHint,
        parserId: 'generic-text-statement',
        parserVersion: '1',
        reconciled: false,
        issues: [],
        rows: [],
        evidence: {},
    };
    const checks: { page: number; sourceRowId: string; date: string; running?: number; delta?: number }[] = [];
    const amountColumns = mapping.mode === 'separate' ? [mapping.debit, mapping.credit] : [mapping.amount];
    const currencyColumns = [...amountColumns, mapping.balance].filter((value): value is number => value !== undefined);
    const hasDate = new Set<number>();
    let lastRow: (typeof result.rows)[number] | undefined;
    let lastPage = 0;
    for (const row of tableRows) {
        const cell = (column?: number) => column === undefined ? '' : row.cells[column] ?? '';
        if (row.page !== lastPage) lastRow = undefined;
        lastPage = row.page;
        const statedDate = cell(mapping.date);
        if (!looksLikeDate(statedDate)) {
            const label = row.cells.filter(Boolean).join(' ');
            if (/^(?:page\s+\d|account statement|statement summary|opening balance|closing balance|totals?|balance (?:brought|carried)|end of statement|\*+)/i.test(label)) {
                lastRow = undefined;
                continue;
            } else if (lastRow && mapping.description !== undefined && cell(mapping.description) && row.cells.every((value, index) => !value || index === mapping.description)) {
                lastRow.description += ` ${draft.redact(cell(mapping.description))}`;
            }
            const hasAmount = amountColumns.some(index => signedMoney(cell(index), targetCurrency));
            if (hasAmount && (statedDate || row.cells.some(looksLikeDate) || (cell(mapping.description) && cell(mapping.balance)))) {
                result.issues.push({ page: row.page, pageReview: true, message: 'A line with a transaction amount could not be aligned with the selected date column.' });
            }
            continue;
        }
        hasDate.add(row.page);
        for (const index of currencyColumns) {
            const cellCurrency = detectCellCurrency(cell(index));
            if (cellCurrency && cellCurrency !== targetCurrency) {
                throw new Error(currencyMismatchMessage(cellCurrency, targetCurrency));
            }
        }
        const amountDate = parseDate(statedDate, mapping.dateOrder!);
        const value = transactionValue(row.cells, mapping, targetCurrency);
        const running = signedMoney(cell(mapping.balance), targetCurrency);
        const dateToken = row.items.find(item => display(item.text) === statedDate);
        const sourceRowId = row.sourceRowId ?? dateToken?.locator ?? `p${row.page}-r${row.line}`;
        if (!amountDate || !value || (mapping.balance !== undefined && running === undefined)) {
            result.issues.push({
                page: row.page,
                sourceRowId,
                message: !amountDate
                    ? 'This transaction date could not be read with the selected date order.'
                    : !value
                        ? 'The debit, credit, or amount direction on this row needs review.'
                        : 'The running balance on this row could not be read.',
            });
        }
        if (scanValueNeedsReview(row.items)) {
            result.issues.push({ page: row.page, sourceRowId, blocksRow: true, message: 'Check the scanned date and amounts against the source page, then save the row.' });
        }
        const transaction: StatementRow = {
            sourceRowId,
            amountDate,
            description: draft.redact(cell(mapping.description)),
            reference: draft.redact(cell(mapping.reference)) || undefined,
            amount: value ? fromMinorUnits(value.minor, targetCurrency) : 0,
            amountType: value?.amountType ?? 'Debit',
        };
        result.rows.push(transaction);
        result.evidence![sourceRowId] = { position: row.sourcePosition ?? dateToken?.position, runningPaise: running };
        lastRow = transaction;
        checks.push({ page: row.page, sourceRowId, date: amountDate, running, delta: value && (value.amountType === 'Credit' ? value.minor : -value.minor) });
    }
    if (!result.rows.some(row => row.amount > 0 && row.amountDate)) throw new Error('No valid transactions matched these columns. Check the date and amount columns against the examples.');
    for (const [index, lines] of draft.pages.entries()) {
        if (draft.markedPage !== undefined && draft.markedPage !== index + 1) continue;
        if (!lines.length || (!hasDate.has(index + 1) && lines.some(line => line.items.some(item => looksLikeDate(item.text)) && line.items.some(item => signedMoney(item.text, targetCurrency) !== undefined)))) {
            result.issues.push({ page: index + 1, pageReview: true, message: 'Check this page for missing transactions.' });
        }
    }
    const dated = checks.filter(check => check.date);
    const dates = dated.map(check => check.date).sort();
    result.statementFrom = dates[0];
    result.statementTo = dates.at(-1);
    const descending = dated.length > 1 && dated[0].date > dated[dated.length - 1].date;
    const ordered = descending ? [...checks].reverse() : checks;
    let compared = 0;
    for (let index = 1; index < ordered.length; index++) {
        const previous = ordered[index - 1];
        const current = ordered[index];
        if (previous.running === undefined || current.running === undefined || current.delta === undefined) continue;
        compared++;
        if (previous.running + current.delta !== current.running) {
            result.issues.push({ page: current.page, sourceRowId: current.sourceRowId, reconciliation: true, message: 'This transaction does not match the change in the running balance.' });
        }
    }
    if (!compared) result.issues.push({ page: result.rows.length ? checks[0].page : 1, reconciliation: true, message: 'Running balances could not be verified. Check the directions, dates and totals before importing.' });
    result.reconciled = compared > 0 && result.issues.length === 0;
    return result;
}

export function autoMapStatement(draft: GenericStatementDraft, targetCurrency: CurrencyCode = DEFAULT_CURRENCY) {
    for (const [layoutIndex, layout] of draft.layouts.entries()) {
        const mapping = layout.mapping;
        if (!layout.header || mappingError(mapping)) continue;
        if (mapping.mode === 'separate' && (mapping.debit === undefined || mapping.credit === undefined)) continue;
        if (mapping.description === undefined) {
            const identified = [mapping.date, mapping.reference, mapping.balance, mapping.debit, mapping.credit, mapping.amount, mapping.direction].filter(index => index !== undefined);
            if (identified.length !== layout.columns.length) continue;
        }
        if (mapping.mode === 'signed' && !/^signed\b/i.test(layout.columns[mapping.amount!].label)) {
            const amounts = readLayoutRows(draft, layoutIndex)
                .filter(row => looksLikeDate(row.cells[mapping.date!])).map(row => row.cells[mapping.amount!]).filter(Boolean);
            if (!amounts.length || !amounts.every(amount => /^(?:\s*[+−-]|\s*\([\d.,]+\)\s*$)|(?:Dr|Cr)\)?\s*$/i.test(amount))) continue;
        }
        try {
            const statement = parseGenericStatement(draft, layoutIndex, mapping, targetCurrency);
            if (statement.rows.some(row => row.amount === 0 || !row.amountDate)) continue;
            return { statement, layoutIndex };
        } catch (error) {
            if (error instanceof Error && (error.message.startsWith('Only INR') || error.message.startsWith('This statement uses'))) {
                throw error;
            }
        }
    }
}
