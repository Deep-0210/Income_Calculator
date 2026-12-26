import { ParsedStatement, StatementRow } from '../../Components/Types/StatementImport';
import { looksLikeDate, parseDate } from './GenericStatementDates';
import { ColumnMapping, GenericStatementDraft, readLayoutRows } from './GenericStatementLayout';
import { money } from './StatementText';

const blank = (value: string) => !value || /^[-–—]+$/u.test(value) || /^0+(?:\.00?)?$/.test(value);
const foreignAmount = /^(?:[+$−-]?[€£¥$]|(?:USD|EUR|GBP|AED|CAD|AUD|SGD|NZD|JPY|CHF|CNY|HKD|SAR|QAR|ZAR|BHD|OMR|KWD)\s*[+-]?[\d.,])|\d\s*(?:USD|EUR|GBP|AED|CAD|AUD|SGD|NZD|JPY|CHF|CNY|HKD|SAR|QAR|ZAR|BHD|OMR|KWD)$/i;
const directionOf = (value: string): StatementRow['amountType'] | undefined => {
    const label = value.toLowerCase().replace(/[^a-z]/g, '');
    if (/^(?:d|dr|debit|withdrawal|withdrawals|out|moneyout|paidout)$/.test(label)) return 'Debit';
    if (/^(?:c|cr|credit|deposit|deposits|in|moneyin|paidin)$/.test(label)) return 'Credit';
};

function signedMoney(value: string) {
    const input = value.replace(/−/g, '-').replace(/^\(\s*([\d.,]+)\s*\)$/, '-$1');
    return money(input, 'balance');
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

function transactionValue(cells: string[], mapping: ColumnMapping) {
    const value = (column?: number) => column === undefined ? '' : cells[column] ?? '';
    if (mapping.mode === 'separate') {
        const debit = value(mapping.debit);
        const credit = value(mapping.credit);
        if (blank(debit) === blank(credit)) return;
        const amountType = blank(debit) ? 'Credit' : 'Debit';
        const paise = money((amountType === 'Credit' ? credit : debit).replace(/−/g, '-'), amountType);
        if (paise && paise > 0) return { paise, amountType } as const;
        return;
    }
    const amount = value(mapping.amount);
    const paise = signedMoney(amount);
    if (!paise) return;
    const amountType: StatementRow['amountType'] | undefined = mapping.mode === 'typed'
        ? directionOf(value(mapping.direction)) : paise < 0 ? 'Debit' : 'Credit';
    const indicator = /(?:^\s*[-−]|^\s*\([\d.,]+\)\s*$|\(?\s*Dr\s*\)?\s*$)/i.test(amount) ? 'Debit'
        : /(?:^\s*\+|\(?\s*Cr\s*\)?\s*$)/i.test(amount) ? 'Credit' : undefined;
    if (!amountType || indicator && indicator !== amountType) return;
    return { paise: Math.abs(paise), amountType };
}

export function parseGenericStatement(draft: GenericStatementDraft, layoutIndex: number, mapping: ColumnMapping) {
    const error = mappingError(mapping);
    if (error) throw new Error(error);
    if (draft.foreignCurrency || draft.metadata.detectedCurrency && draft.metadata.detectedCurrency !== 'INR') {
        throw new Error('Only INR bank statements can be imported.');
    }
    const tableRows = readLayoutRows(draft, layoutIndex);
    const result: Omit<ParsedStatement, 'statementHash'> = {
        detectedCurrency: draft.metadata.detectedCurrency, maskedAccountHint: draft.metadata.maskedAccountHint,
        parserId: 'generic-text-statement', parserVersion: '1',
        reconciled: false, issues: [], rows: [],
    };
    const checks: { page: number; sourceRowId: string; date: string; running?: number; delta?: number }[] = [];
    const amountColumns = mapping.mode === 'separate' ? [mapping.debit, mapping.credit] : [mapping.amount];
    const foreignColumns = [...amountColumns, mapping.balance].filter((value): value is number => value !== undefined);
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
            const hasAmount = amountColumns.some(index => signedMoney(cell(index)));
            if (hasAmount && (statedDate || row.cells.some(looksLikeDate) || cell(mapping.description) && cell(mapping.balance))) {
                result.issues.push({ page: row.page, message: 'A line with a transaction amount could not be aligned with the selected date column.' });
            }
            continue;
        }
        hasDate.add(row.page);
        if (foreignColumns.some(index => foreignAmount.test(cell(index)))) throw new Error('Only INR bank statements can be imported.');
        const amountDate = parseDate(statedDate, mapping.dateOrder!);
        const value = transactionValue(row.cells, mapping);
        const running = signedMoney(cell(mapping.balance));
        const sourceRowId = `p${row.page}-r${row.line}`;
        if (!amountDate || !value || mapping.balance !== undefined && running === undefined) {
            result.issues.push({
                page: row.page, sourceRowId,
                message: !amountDate ? 'This transaction date could not be read with the selected date order.'
                    : !value ? 'The debit, credit, or amount direction on this row needs review.'
                        : 'The running balance on this row could not be read.',
            });
        }
        const transaction: StatementRow = {
            sourceRowId, amountDate, description: draft.redact(cell(mapping.description)),
            reference: draft.redact(cell(mapping.reference)) || undefined,
            amount: value ? value.paise / 100 : 0, amountType: value?.amountType ?? 'Debit',
        };
        result.rows.push(transaction);
        lastRow = transaction;
        checks.push({ page: row.page, sourceRowId, date: amountDate, running, delta: value && (value.amountType === 'Credit' ? value.paise : -value.paise) });
    }
    if (!result.rows.some(row => row.amount > 0 && row.amountDate)) throw new Error('No valid transactions matched these columns. Check the date and amount columns against the examples.');
    for (const [index, lines] of draft.pages.entries()) {
        if (!lines.length || !hasDate.has(index + 1) && lines.some(line => line.items.some(item => looksLikeDate(item.text)) && line.items.some(item => signedMoney(item.text) !== undefined))) {
            result.issues.push({ page: index + 1, message: 'Check this page for missing transactions.' });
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
            result.issues.push({ page: current.page, sourceRowId: current.sourceRowId, message: 'This transaction does not match the change in the running balance.' });
        }
    }
    if (!compared) result.issues.push({ page: result.rows.length ? checks[0].page : 1, message: 'Running balances could not be verified. Check the directions, dates and totals before importing.' });
    result.reconciled = compared > 0 && result.issues.length === 0;
    return result;
}

export function autoMapStatement(draft: GenericStatementDraft) {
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
            const statement = parseGenericStatement(draft, layoutIndex, mapping);
            if (statement.rows.some(row => row.amount === 0 || !row.amountDate)) continue;
            return { statement, layoutIndex };
        } catch (error) {
            if (error instanceof Error && error.message.startsWith('Only INR')) throw error;
        }
    }
}
