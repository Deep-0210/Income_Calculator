import { ParsedStatement, StatementRow } from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, fromMinorUnits } from '../../Utils/currency';
import { reconcileReviewedRows, rowPage } from '../StatementReview';
import { dateOrderEvidence, looksLikeDate, parseDate } from './GenericStatementDates';
import { columnAnchor, ColumnMapping, GenericStatementDraft, hasLayoutHeaderOnPage, LayoutColumn, readLayoutRows } from './GenericStatementLayout';
import { currencyMarkerMatches, display, Line, lineText, money, parseMoneyParts } from './StatementText';
import { scanValueNeedsReview } from './ScanLayout';

const blank = (value: string) => !value || /^[-–—]+$/u.test(value) || /^0+(?:[.,]0+)?$/.test(value);
const directionOf = (value: string): StatementRow['amountType'] | undefined => {
    const label = value.normalize('NFKD').toLowerCase().replace(/[^a-z]/g, '');
    if (/^(?:d|dr|debit|withdrawals?|out|moneyout|paidout|soll|cargo|debito)$/.test(label)) return 'Debit';
    if (/^(?:c|cr|credit|deposits?|in|moneyin|paidin|haben|abono|credito)$/.test(label)) return 'Credit';
};

export function statementCurrencyMismatch(draft: GenericStatementDraft, currency: CurrencyCode) {
    return [draft.metadata.detectedCurrency, draft.headerCurrency].find(marker => marker && !currencyMarkerMatches(marker, currency));
}

export function currencyMismatchMessage(detected: string, target: CurrencyCode): string {
    if (target === DEFAULT_CURRENCY) {
        return 'Only INR bank statements can be imported into an INR account.';
    }
    return `This statement uses ${detected}, which does not match the selected ${target} account.`;
}

const summaryLabels = {
    openingBalancePaise: /^(?:opening balance|starting balance|anfangssaldo|saldo inicial|solde initial)\b[\s:=]*/i,
    closingBalancePaise: /^(?:closing balance|ending balance|endsaldo|saldo final|solde final)\b[\s:=]*/i,
    declaredDebitPaise: /^(?:total (?:debits?|withdrawals?|money out)|summe soll|total des debits)\b[\s:=]*/i,
    declaredCreditPaise: /^(?:total (?:credits?|deposits?|money in)|summe haben|total des credits)\b[\s:=]*/i,
};

const summaryTableHeaders = {
    openingBalancePaise: /^(?:opening|starting|previous)\s+bal(?:ance)?$|^(?:anfangssaldo|saldo\s+inicial|solde\s+initial)$/i,
    closingBalancePaise: /^(?:closing|ending|new)\s+bal(?:ance)?$|^(?:closing\s+bal|ending\s+bal|endsaldo|saldo\s+final|solde\s+final)$/i,
    declaredDebitPaise: /^(?:total\s+)?(?:debits?|withdrawals?|money\s+out|outflows?)$|^(?:summe\s+soll|soll|total\s+des\s+debits)$/i,
    declaredCreditPaise: /^(?:total\s+)?(?:credits?|deposits?|money\s+in|inflows?)$|^(?:summe\s+haben|haben|total\s+des\s+credits)$/i,
};

function groupSummaryColumns(line: Line): LayoutColumn[] {
    const columns: LayoutColumn[] = [];
    for (const item of line.items) {
        const label = display(item.text);
        if (!label) continue;
        const right = item.x + item.width;
        const previous = columns.at(-1);
        if (previous && item.x - previous.right <= 10) {
            previous.label = `${previous.label} ${label}`;
            previous.right = Math.max(previous.right, right);
        } else {
            columns.push({ label, x: item.x, right });
        }
    }
    return columns;
}

function nearestSummaryAmount(header: LayoutColumn, valueLine: Line, currency: CurrencyCode) {
    const center = (header.x + header.right) / 2;
    let bestText: string | undefined;
    let bestDistance = 85;
    for (const item of valueLine.items) {
        const text = display(item.text);
        if (!text) continue;
        const distance = Math.abs(item.x + item.width / 2 - center);
        if (distance < bestDistance && money(text, 'balance', currency) !== undefined) {
            bestDistance = distance;
            bestText = text;
        }
    }
    return bestText === undefined ? undefined : money(bestText, 'balance', currency);
}

function printedTotals(draft: GenericStatementDraft, currency: CurrencyCode) {
    if (draft.markedPage !== undefined) return {};
    const lines = draft.pages.flatMap(page => page.map(line => lineText(line).normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
    const totals: Partial<Record<keyof typeof summaryLabels, number>> = Object.fromEntries(Object.entries(summaryLabels).flatMap(([key, label]) => {
        const amounts = new Set(lines.filter(line => label.test(line)).flatMap(line => {
            const amount = money(line.replace(label, ''), 'balance', currency);
            return amount === undefined ? [] : [amount];
        }));
        return amounts.size === 1 ? [[key, amounts.values().next().value!]] : [];
    }));

    // Support 2-line horizontal summary grids (e.g. "Opening Balance | Debits | Credits | Closing Bal" with values underneath).
    for (const page of draft.pages) {
        for (let i = 0; i + 1 < page.length; i++) {
            const columns = groupSummaryColumns(page[i]);
            if (columns.length < 2) continue;
            const valueLine = page[i + 1];
            if (valueLine.items.some(item => looksLikeDate(display(item.text)))) continue;
            const matched = columns.map(column => ({
                column,
                key: (Object.keys(summaryTableHeaders) as (keyof typeof summaryTableHeaders)[])
                    .find(key => summaryTableHeaders[key].test(column.label.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))),
            }));
            const hitCount = matched.filter(entry => entry.key !== undefined).length;
            const hasBalanceHeader = matched.some(entry => entry.key === 'openingBalancePaise' || entry.key === 'closingBalancePaise');
            if (hitCount < 2 || (!hasBalanceHeader && hitCount < 3)) continue;
            for (const entry of matched) {
                if (!entry.key) continue;
                totals[entry.key] ??= nearestSummaryAmount(entry.column, valueLine, currency);
            }
        }
    }
    return totals;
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

interface ColumnSigns {
    debitHasPositive: boolean;
    creditHasPositive: boolean;
}

function transactionValue(cells: string[], mapping: ColumnMapping, currency: CurrencyCode, columnSigns?: ColumnSigns) {
    const value = (column?: number) => column === undefined ? '' : cells[column] ?? '';
    if (mapping.mode === 'separate') {
        const debit = value(mapping.debit);
        const credit = value(mapping.credit);
        if (blank(debit) === blank(credit)) return;
        const inCredit = blank(debit);
        const rawText = inCredit ? credit : debit;
        const marker = parseMoneyParts(rawText)?.direction;
        if (marker && marker !== (inCredit ? 'Credit' : 'Debit')) return;
        const rawMinor = money(rawText, 'balance', currency);
        if (!rawMinor) return;
        if (rawMinor < 0) {
            const hasPositiveInSameCol = inCredit ? columnSigns?.creditHasPositive : columnSigns?.debitHasPositive;
            // A negative entry inside an otherwise-positive Debit or Credit column is a reversal of direction.
            const reversed = Boolean(hasPositiveInSameCol);
            const amountType: StatementRow['amountType'] = reversed ? (inCredit ? 'Debit' : 'Credit') : (inCredit ? 'Credit' : 'Debit');
            return { minor: Math.abs(rawMinor), amountType, reversed } as const;
        }
        return { minor: rawMinor, amountType: (inCredit ? 'Credit' : 'Debit') as StatementRow['amountType'], reversed: false } as const;
    }
    const amount = value(mapping.amount);
    const minor = money(amount, 'balance', currency);
    if (!minor) return;
    const amountType: StatementRow['amountType'] | undefined = mapping.mode === 'typed'
        ? directionOf(value(mapping.direction)) : minor < 0 ? 'Debit' : 'Credit';
    const indicator = parseMoneyParts(amount)?.direction;
    if (!amountType || (indicator && indicator !== amountType)) return;
    return { minor: Math.abs(minor), amountType, reversed: false } as const;
}

export function parseGenericStatement(
    draft: GenericStatementDraft,
    layoutIndex: number,
    mapping: ColumnMapping,
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
) {
    const error = mappingError(mapping);
    if (error) throw new Error(error);
    const detected = statementCurrencyMismatch(draft, targetCurrency);
    if (detected && detected !== targetCurrency) {
        throw new Error(currencyMismatchMessage(detected, targetCurrency));
    }

    const tableRows = readLayoutRows(draft, layoutIndex);
    const result: Omit<ParsedStatement, 'statementHash'> = {
        ...printedTotals(draft, targetCurrency),
        currency: targetCurrency,
        detectedCurrency: draft.metadata.detectedCurrency ?? (draft.headerCurrency?.length === 3 ? draft.headerCurrency : null),
        maskedAccountHint: draft.metadata.maskedAccountHint,
        parserId: 'generic-text-statement',
        parserVersion: '1',
        reconciled: false,
        issues: [],
        rows: [],
        evidence: {},
    };
    const amountColumns = mapping.mode === 'separate' ? [mapping.debit, mapping.credit] : [mapping.amount];
    const currencyColumns = [...amountColumns, mapping.balance].filter((value): value is number => value !== undefined);
    const hasDate = new Set<number>();
    let lastRow: (typeof result.rows)[number] | undefined;
    const columnSigns: ColumnSigns | undefined = mapping.mode === 'separate' ? {
        debitHasPositive: mapping.debit !== undefined && tableRows.some(row => {
            if (!looksLikeDate(row.cells[mapping.date!])) return false;
            const amount = money(row.cells[mapping.debit!], 'balance', targetCurrency);
            return amount !== undefined && amount > 0;
        }),
        creditHasPositive: mapping.credit !== undefined && tableRows.some(row => {
            if (!looksLikeDate(row.cells[mapping.date!])) return false;
            const amount = money(row.cells[mapping.credit!], 'balance', targetCurrency);
            return amount !== undefined && amount > 0;
        }),
    } : undefined;
    let reversalShiftMinor = 0;
    let debitMinorTotal = 0;
    let creditMinorTotal = 0;
    let expectingSummaryValues = false;

    for (const row of tableRows) {
        const cell = (column?: number) => column === undefined ? '' : row.cells[column] ?? '';
        const statedDate = cell(mapping.date);
        const phantomSummary = /^(?:opening balance|closing balance|balance (?:brought|carried) forward|brought forward|carried forward|balance [bc]\/f)$/i;
        if (!looksLikeDate(statedDate)) {
            if (expectingSummaryValues) {
                expectingSummaryValues = false;
                if (row.items.length > 0 && row.items.every(item => money(display(item.text), 'balance', targetCurrency) !== undefined || /^[\d.,+\-₹$€£¥]+$/.test(display(item.text)))) {
                    lastRow = undefined;
                    continue;
                }
            }
            const summaryCols = groupSummaryColumns({ y: 0, items: row.items });
            const summaryHits = summaryCols.filter(col => (Object.values(summaryTableHeaders) as RegExp[])
                .some(pattern => pattern.test(col.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '')))).length;
            if (summaryHits >= 2) {
                expectingSummaryValues = true;
                lastRow = undefined;
                continue;
            }
            const label = row.cells.filter(Boolean).join(' ');
            const normalizedLabel = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            if (Object.values(summaryLabels).some(pattern => pattern.test(normalizedLabel))
                || /^(?:page\s+\d|account statement|statement\s+(?:of\s+account|summary|period|date|details)|from\s*[:=-]\s*\d|totals?\b|balance\s+(?:brought|carried)|brought forward|carried forward|continued\b|terms and conditions|generated\s+on|this is a computer generated|registered office|end of statement|\*+)/i.test(normalizedLabel)
                || /@|https?:|www\.|toll\s*free/i.test(normalizedLabel)) {
                lastRow = undefined;
                continue;
            } else if (lastRow && mapping.description !== undefined && cell(mapping.description) && row.cells.every((value, index) => !value || index === mapping.description)) {
                lastRow.description = display(`${lastRow.description} ${draft.redact(cell(mapping.description))}`);
            }
            const hasAmount = amountColumns.some(index => money(cell(index), 'balance', targetCurrency));
            if (hasAmount && (statedDate || row.cells.some(looksLikeDate) || (cell(mapping.description) && cell(mapping.balance)))) {
                result.issues.push({ page: row.page, pageReview: true, message: 'A line with a transaction amount could not be aligned with the selected date column.' });
            }
            continue;
        }
        if (phantomSummary.test(cell(mapping.description).trim()) && !amountColumns.some(index => money(cell(index), 'balance', targetCurrency))) {
            lastRow = undefined;
            continue;
        }
        hasDate.add(row.page);
        for (const index of currencyColumns) {
            const cellCurrency = parseMoneyParts(cell(index))?.currencies.find(marker => !currencyMarkerMatches(marker, targetCurrency));
            if (cellCurrency) {
                throw new Error(currencyMismatchMessage(cellCurrency, targetCurrency));
            }
        }
        const amountDate = parseDate(statedDate, mapping.dateOrder!);
        const value = transactionValue(row.cells, mapping, targetCurrency, columnSigns);
        const running = money(cell(mapping.balance), 'balance', targetCurrency);
        const dateToken = columnAnchor(row.cellItems[mapping.date!] ?? []) ?? row.items.find(item => display(item.text) === statedDate);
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
        if (scanValueNeedsReview(row.items, targetCurrency)) {
            result.issues.push({ page: row.page, sourceRowId, blocksRow: true, message: 'Check the scanned date and amounts against the source page, then save the row.' });
        }
        if (value) {
            if (value.reversed) reversalShiftMinor += value.minor;
            if (value.amountType === 'Debit') debitMinorTotal += value.minor;
            else creditMinorTotal += value.minor;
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
    }
    if (!result.rows.some(row => row.amount > 0 && row.amountDate)) throw new Error('No valid transactions matched these columns. Check the date and amount columns against the examples.');
    if (reversalShiftMinor > 0 && result.declaredDebitPaise !== undefined && result.declaredDebitPaise + reversalShiftMinor === debitMinorTotal
        && (result.declaredCreditPaise === undefined || result.declaredCreditPaise + reversalShiftMinor === creditMinorTotal)) {
        result.declaredDebitPaise += reversalShiftMinor;
        if (result.declaredCreditPaise !== undefined) result.declaredCreditPaise += reversalShiftMinor;
    }
    const hasMarkedRows = Boolean(draft.layouts[layoutIndex]?.markedRows?.length);
    for (const [index, lines] of draft.pages.entries()) {
        if (draft.markedPage !== undefined && draft.markedPage !== index + 1) continue;
        if (hasMarkedRows) continue;
        if (!lines.length || (!hasDate.has(index + 1) && lines.some(line => line.items.some(item => looksLikeDate(item.text)) && line.items.some(item => money(item.text, 'balance', targetCurrency) !== undefined)))) {
            result.issues.push({ page: index + 1, pageReview: true, message: 'Check this page for missing transactions.' });
        }
    }
    const dates = result.rows.map(row => row.amountDate).filter(Boolean).sort();
    result.statementFrom = dates[0];
    result.statementTo = dates.at(-1);
    return reconcileReviewedRows(result, result.rows, []);
}

function readRecognizedLayout(draft: GenericStatementDraft, layoutIndex: number, currency: CurrencyCode) {
    const layout = draft.layouts[layoutIndex];
    const mapping = layout.mapping;
    if (!layout.header || mappingError(mapping)) return;
    if (mapping.description === undefined) {
        const identified = [mapping.date, mapping.reference, mapping.balance, mapping.debit, mapping.credit, mapping.amount, mapping.direction].filter(index => index !== undefined);
        if (identified.length !== layout.columns.length) return;
    }
    let requiresBalanceCheck = mapping.mode === 'separate' && (mapping.debit === undefined || mapping.credit === undefined);
    if (mapping.mode === 'signed' && !/^signed\b/i.test(layout.columns[mapping.amount!].label)) {
        const amounts = readLayoutRows(draft, layoutIndex)
            .filter(row => looksLikeDate(row.cells[mapping.date!])).map(row => row.cells[mapping.amount!]).filter(Boolean);
        const directions = amounts.map(amount => parseMoneyParts(amount)?.direction);
        if (!directions.some(Boolean)) return;
        requiresBalanceCheck = directions.some(direction => !direction);
    }
    try {
        const statement = parseGenericStatement(draft, layoutIndex, mapping, currency);
        if ((!requiresBalanceCheck || statement.reconciled) && !statement.rows.some(row => row.amount === 0 || !row.amountDate)) return statement;
    } catch (error) {
        if (error instanceof Error && (error.message.startsWith('Only INR') || error.message.startsWith('This statement uses'))) throw error;
    }
}

function completeMissingPages(draft: GenericStatementDraft, base: ReturnType<typeof parseGenericStatement>, layoutIndex: number, currency: CurrencyCode) {
    const readPages = new Set(base.rows.map(row => rowPage(row.sourceRowId)));
    const missing = [...new Set(base.issues.flatMap(issue => issue.pageReview && !readPages.has(issue.page) ? [issue.page] : []))];
    if (!missing.length || base.rows.some(row => base.evidence?.[row.sourceRowId]?.runningPaise === undefined)) return;

    const candidates = new Map<number, { rows: StatementRow[]; evidence: NonNullable<ParsedStatement['evidence']> }>();
    const ambiguous = new Set<number>();
    for (const [index, layout] of draft.layouts.entries()) {
        if (index === layoutIndex || !layout.header || layout.mapping.balance === undefined) continue;
        const pages = missing.filter(page => hasLayoutHeaderOnPage(draft, index, page));
        if (!pages.length) continue;
        const statement = readRecognizedLayout(draft, index, currency);
        if (!statement) continue;
        for (const page of pages) {
            if (statement.issues.some(issue => issue.page === page && !issue.reconciliation)) continue;
            const rows = statement.rows.filter(row => rowPage(row.sourceRowId) === page);
            if (!rows.length || rows.some(row => statement.evidence?.[row.sourceRowId]?.runningPaise === undefined)) continue;
            const evidence = Object.fromEntries(rows.map(row => [row.sourceRowId, statement.evidence![row.sourceRowId]]));
            const existing = candidates.get(page);
            if (existing && JSON.stringify(existing) !== JSON.stringify({ rows, evidence })) ambiguous.add(page);
            else candidates.set(page, { rows, evidence });
        }
    }
    for (const page of ambiguous) candidates.delete(page);
    if (!candidates.size) return;
    const rows = [...base.rows, ...[...candidates.values()].flatMap(candidate => candidate.rows)]
        .sort((first, second) => rowPage(first.sourceRowId) - rowPage(second.sourceRowId));
    const evidence = Object.assign({}, base.evidence, ...[...candidates.values()].map(candidate => candidate.evidence));
    const dates = rows.map(row => row.amountDate).sort();
    const statement = reconcileReviewedRows({
        ...base, evidence, statementFrom: dates[0], statementTo: dates.at(-1),
        issues: base.issues.filter(issue => !candidates.has(issue.page)),
    }, rows, []);
    if (!statement.issues.some(issue => issue.reconciliation)) return statement;
}

export function autoMapStatement(draft: GenericStatementDraft, targetCurrency: CurrencyCode = DEFAULT_CURRENCY) {
    for (const [layoutIndex] of draft.layouts.entries()) {
        const statement = readRecognizedLayout(draft, layoutIndex, targetCurrency);
        if (!statement) continue;
        const combined = completeMissingPages(draft, statement, layoutIndex, targetCurrency);
        return combined ? { statement: combined } : { statement, layoutIndex };
    }
}

export function inferBalancedMapping(draft: GenericStatementDraft, currency: CurrencyCode) {
    // An understood financial header takes precedence over inference from the numbers.
    if (draft.layouts.some(({ mapping }) => [mapping.amount, mapping.debit, mapping.credit].some(index => index !== undefined))) return;

    const sourceCount = draft.pages.flat().filter(line => line.items.some(item => looksLikeDate(item.text))
        && line.items.some(item => /\d/.test(parseMoneyParts(item.text)?.number ?? ''))).length;
    if (sourceCount < 3) return;
    let verified: { layoutIndex: number; mapping: ColumnMapping; statement: ReturnType<typeof parseGenericStatement>; signature: string } | undefined;

    for (const [layoutIndex, layout] of draft.layouts.entries()) {
        const rows = readLayoutRows(draft, layoutIndex).filter(row => row.cells.some(looksLikeDate));
        if (rows.length !== sourceCount) continue;
        const indices = layout.columns.map((_column, index) => index);
        const dateColumns = indices.filter(index => rows.every(row => looksLikeDate(row.cells[index])));
        if (dateColumns.length !== 1) continue;
        const [date] = dateColumns;
        const evidence = new Set(rows.map(row => dateOrderEvidence(row.cells[date])));
        const dayFirst = evidence.has('day-first');
        const monthFirst = evidence.has('month-first');
        if ((dayFirst && monthFirst) || (!dayFirst && !monthFirst && evidence.has('ambiguous'))) continue;
        const dateOrder = dayFirst ? 'day-first' : monthFirst ? 'month-first' : 'as-written';
        if (rows.some(row => !parseDate(row.cells[date], dateOrder))) continue;

        const populated = indices.filter(index => index !== date && rows.some(row => row.cells[index]));
        const numeric = populated.filter(index => rows.every(row => blank(row.cells[index]) || money(row.cells[index], 'balance', currency) !== undefined));
        if (numeric.length < 1 || numeric.length > 3) continue;
        const text = populated.filter(index => !numeric.includes(index));
        const direction = text.find(index => rows.every(row => directionOf(row.cells[index])));
        const descriptions = text.filter(index => index !== direction);
        if (descriptions.length > 1 || (direction !== undefined && numeric.length > 2)) continue;
        const [description] = descriptions;
        if (description !== undefined && !rows.some(row => /\p{L}/u.test(row.cells[description]) && !parseMoneyParts(row.cells[description]))) continue;

        const candidates: Array<{ balance?: number; rest: number[] }> = numeric.length === 1
            ? [{ balance: undefined, rest: [numeric[0]] }]
            : numeric.map(balance => ({ balance, rest: numeric.filter(index => index !== balance) }));

        for (const { balance, rest } of candidates) {
            if (balance !== undefined && !rows.every(row => money(row.cells[balance], 'balance', currency) !== undefined)) continue;
            const [first, second] = rest;
            const fields = { date, dateOrder, description, balance } as const;
            const mappings: ColumnMapping[] = second === undefined
                ? [{ ...fields, mode: direction === undefined ? 'signed' : 'typed', amount: first, direction }]
                : [{ ...fields, mode: 'separate', debit: first, credit: second }, { ...fields, mode: 'separate', debit: second, credit: first }];
            for (const mapping of mappings) {
                if (rows.some(row => !transactionValue(row.cells, mapping, currency))) continue;
                // For a plain single amount column, require independent signs or debit/credit markers.
                if (mapping.mode === 'signed' && !rows.every(row => parseMoneyParts(row.cells[first])?.direction)) continue;
                const statement = parseGenericStatement(draft, layoutIndex, mapping, currency);
                const verifiedOk = balance !== undefined
                    ? statement.reconciled
                    : statement.reconciled || !statement.issues.some(issue => !issue.reconciliationUnavailable);
                if (statement.rows.length !== sourceCount || !verifiedOk) continue;
                const signature = JSON.stringify([statement.rows, statement.evidence]);
                if (verified && verified.signature !== signature) return;
                verified ??= { layoutIndex, mapping, statement, signature };
            }
        }
    }
    if (!verified) return;
    const { layoutIndex, mapping, statement } = verified;
    draft.layouts[layoutIndex].mapping = mapping;
    return { layoutIndex, statement };
}
