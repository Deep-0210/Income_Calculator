import {
    ParsedStatement,
    PositionedText,
    SavedBankMapping,
    StatementPage,
} from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../../Utils/currency';
import { automaticImportProblem } from '../StatementReview';
import { prepareStatement, StatementTableError } from './index';
import {
    autoMapStatement,
    currencyMismatchMessage,
    inferBalancedMapping,
    mappingError,
    parseGenericStatement,
    statementCurrencyMismatch,
} from './GenericStatement';
import { dateOrderEvidence, looksLikeDate } from './GenericStatementDates';
import {
    columnRole,
    ColumnMapping,
    GenericStatementDraft,
    LayoutColumn,
} from './GenericStatementLayout';
import { matchSavedMappings } from './SavedMapping';
import {
    currencyMarkers,
    display,
    Line,
    money,
    parseMoneyParts,
    statementMetadata,
} from './StatementText';

const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_TABULAR_IMPORT_ROWS = 10_000;
const DELIMITERS = [',', ';', '\t', '|'] as const;
const SUMMARY_OR_TOTAL_ROW = /^(?:opening balance|closing balance|starting balance|ending balance|total\b|balance [bc]\/f|brought forward|carried forward|end of statement|page\s+\d)/i;
const FIXED_WIDTH_RULE = /^\s*[-=_*+|.]{4,}\s*$/;

export interface CsvReadResult {
    statementHash: string;
    pages: StatementPage[];
    draft?: GenericStatementDraft;
    statement?: Omit<ParsedStatement, 'statementHash'>;
    error?: string;
    sourceRowCount: number;
    redact?: (text: string) => string;
}

export interface TabularInspectionResult {
    draft?: GenericStatementDraft;
    statement?: Omit<ParsedStatement, 'statementHash'>;
    error?: string;
    sourceRowCount: number;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function decodeTextStatement(bytes: ArrayBuffer, label = 'CSV'): string {
    const head = new Uint8Array(bytes.slice(0, Math.min(bytes.byteLength, 2048)));
    if (head.length >= 5
        && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d) {
        throw new Error(`This file is a PDF. Choose a ${label} file or upload it with the .pdf extension.`);
    }
    if (head.includes(0x00)) {
        throw new Error(`This file contains binary data rather than plain ${label} text.`);
    }
    const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const decoded = utf8.includes('\uFFFD')
        ? new TextDecoder('windows-1252', { fatal: false }).decode(bytes)
        : utf8;
    return decoded.replace(/^\uFEFF/, '');
}

function hasNonNumericComma(sampleLines: string[]): boolean {
    for (const line of sampleLines) {
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
                if (inQuotes && line[i + 1] === '"') i++;
                else inQuotes = !inQuotes;
            } else if (!inQuotes && ch === ',') {
                const prev = i > 0 ? line[i - 1] : '';
                const next = i + 1 < line.length ? line[i + 1] : '';
                if (!(/\d/.test(prev) && /\d/.test(next))) return true;
            }
        }
    }
    return false;
}

function chooseDetectedDelimiter(text: string): { delimiter: string | null; bodyText: string } {
    const rawLines = text.split(/\r\n|\n|\r/);
    const sepMatch = /^sep=([,;\t|])$/i.exec((rawLines[0] ?? '').trim());
    if (sepMatch) {
        return { delimiter: sepMatch[1], bodyText: rawLines.slice(1).join('\n') };
    }

    const sample = rawLines.filter(line => line.trim()).slice(0, 30);
    const allowComma = hasNonNumericComma(sample);
    let bestDelimiter: string | null = null;
    let bestScore = 0;

    for (const delimiter of DELIMITERS) {
        if (delimiter === ',' && !allowComma) continue;
        const counts = new Map<number, number>();
        for (const line of sample) {
            const fields = countFieldsOutsideQuotes(line, delimiter);
            if (fields >= 2) counts.set(fields, (counts.get(fields) ?? 0) + 1);
        }
        if (!counts.size) continue;
        let topFreq = 0;
        let topWidth = 0;
        for (const [width, freq] of counts) {
            if (freq > topFreq || (freq === topFreq && width > topWidth)) {
                topFreq = freq;
                topWidth = width;
            }
        }
        const score = topFreq * 100 + topWidth;
        if (score > bestScore) {
            bestScore = score;
            bestDelimiter = delimiter;
        }
    }
    return { delimiter: bestDelimiter, bodyText: text };
}

function countFieldsOutsideQuotes(line: string, delimiter: string): number {
    let fields = 1;
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') i++;
            else inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delimiter) {
            fields++;
        }
    }
    return fields;
}

export function parseDelimitedRecords(text: string, delimiter: string): string[][] {
    const records: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                field += ch;
            }
            continue;
        }
        if (ch === '"' && !field.length) {
            inQuotes = true;
        } else if (ch === delimiter) {
            row.push(display(field));
            field = '';
        } else if (ch === '\r' || ch === '\n') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(display(field));
            field = '';
            if (row.some(Boolean)) records.push(row);
            row = [];
        } else {
            field += ch;
        }
    }

    if (field.length || row.length) {
        row.push(display(field));
        if (row.some(Boolean)) records.push(row);
    }
    return records;
}

function isHeaderCandidate(row: string[]): boolean {
    const populated = row.filter(Boolean);
    if (populated.length < 2) return false;
    if (populated.some(cell => looksLikeDate(cell) || parseMoneyParts(cell) !== undefined)) return false;
    return populated.filter(cell => /[a-zA-Z]{2,}/.test(cell)).length >= 2;
}

function hasRecognizedFinancialHeaders(row: string[]): boolean {
    const roles = row.map(cell => columnRole(cell));
    const hasDate = roles.includes('date') || roles.includes('valueDate');
    const hasAmount = roles.some(role => role === 'debit' || role === 'credit' || role === 'amount');
    return hasDate && hasAmount;
}

function detectTableStart(records: string[][]): { headerIndex: number; hasHeader: boolean } {
    const limit = Math.min(records.length, 60);
    for (let i = 0; i < limit; i++) {
        if (isHeaderCandidate(records[i]) && hasRecognizedFinancialHeaders(records[i])) {
            return { headerIndex: i, hasHeader: true };
        }
    }
    for (let i = 0; i < limit - 1; i++) {
        if (!isHeaderCandidate(records[i])) continue;
        const width = records[i].length;
        const nextRows = records.slice(i + 1, i + 5).filter(next => next.length >= Math.max(2, width - 2) && next.length <= width + 2);
        if (nextRows.some(next => next.some(looksLikeDate) || next.some(cell => money(cell, 'balance', DEFAULT_CURRENCY) !== undefined))) {
            return { headerIndex: i, hasHeader: true };
        }
    }
    return { headerIndex: 0, hasHeader: false };
}

function selectActiveColumns(headerLabels: string[], bodyRows: string[][]): { labels: string[]; indices: number[] } {
    const maxWidth = Math.max(headerLabels.length, ...bodyRows.slice(0, 100).map(row => row.length));
    const active = Array.from({ length: maxWidth }, (_unused, index) => index).filter(index => (
        Boolean(headerLabels[index]) || bodyRows.some(row => Boolean(row[index]))
    ));
    if (active.length <= 14) {
        return {
            labels: active.map((index, pos) => headerLabels[index] || `Column ${pos + 1}`),
            indices: active,
        };
    }

    const prioritized: number[] = [];
    const seenRoles = new Set<string>();
    for (const index of active) {
        const label = headerLabels[index] || '';
        const role = columnRole(label) ?? (/^currency(?:\s+(?:code|iso))?$/i.test(label) ? 'currency' : undefined);
        if (role && !seenRoles.has(role)) {
            seenRoles.add(role);
            prioritized.push(index);
        }
    }
    for (const index of active) {
        if (prioritized.length >= 14) break;
        if (!prioritized.includes(index)) prioritized.push(index);
    }
    prioritized.sort((a, b) => a - b);
    return {
        labels: prioritized.map((index, pos) => headerLabels[index] || `Column ${pos + 1}`),
        indices: prioritized,
    };
}

function inferSignedDateOrder(rows: string[][], dateIndex: number | undefined): ColumnMapping['dateOrder'] | undefined {
    if (dateIndex === undefined) return;
    const evidence = rows.map(row => dateOrderEvidence(row[dateIndex] ?? ''));
    const dayFirst = evidence.includes('day-first');
    const monthFirst = evidence.includes('month-first');
    if (dayFirst && monthFirst) return;
    if (dayFirst !== monthFirst) return dayFirst ? 'day-first' : 'month-first';
    if (!evidence.includes('ambiguous')) return 'as-written';
}

function metadataLinesForDraft(records: string[][], headerIndex: number, hasHeader: boolean): Line[] {
    const preHeader = hasHeader ? records.slice(0, headerIndex) : [];
    const summaryRows = records
        .slice(hasHeader ? headerIndex + 1 : 0)
        .filter(row => SUMMARY_OR_TOTAL_ROW.test(row.filter(Boolean).join(' ')));
    return [...preHeader, ...summaryRows].map((row, index) => {
        const text = display(row.filter(Boolean).join(' '));
        const y = 800 - index * 12;
        return {
            y,
            items: text ? [{ text, page: 1, x: 20, y, width: Math.max(40, text.length * 5), height: 10 }] : [],
        };
    });
}

function detectCurrencyColumnIssue(
    columnLabels: string[],
    bodyRows: string[][],
    targetCurrency: CurrencyCode,
): { headerCurrency?: string; error?: string } {
    const index = columnLabels.findIndex(label => /^currency(?:\s+(?:code|iso))?$/i.test(display(label)));
    if (index < 0) return {};
    const codes = new Set(
        bodyRows
            .map(row => display(row[index] ?? '').toUpperCase())
            .filter(value => /^[A-Z]{3}$/.test(value)),
    );
    if (!codes.size) return {};
    if (codes.size === 1) {
        const only = codes.values().next().value!;
        return only === targetCurrency ? { headerCurrency: only } : { headerCurrency: only };
    }
    const other = [...codes].find(code => code !== targetCurrency);
    if (other) {
        return {
            error: `This CSV contains multiple currencies including ${other}. Export or filter it to ${targetCurrency} before importing.`,
        };
    }
    return {};
}

export function inspectTabularRecords(
    records: string[][],
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
    formatName = 'CSV',
): TabularInspectionResult {
    if (!records.length) {
        return { error: `No rows were found in this ${formatName} file.`, sourceRowCount: 0 };
    }

    const { headerIndex, hasHeader } = detectTableStart(records);
    const headerRecord = hasHeader ? records[headerIndex] : [];
    const bodyStart = hasHeader ? headerIndex + 1 : 0;
    const rawBody = records.slice(bodyStart);
    if (!rawBody.length) {
        return { error: `Include at least one transaction row below the ${formatName} column headers.`, sourceRowCount: 0 };
    }

    const { labels: activeLabels, indices } = selectActiveColumns(headerRecord, rawBody);
    if (activeLabels.length < 2) {
        return { error: `Could not find a multi-column transaction table in this ${formatName} file.`, sourceRowCount: 0 };
    }

    const projectedRows = rawBody
        .map(row => indices.map(colIndex => display(row[colIndex] ?? '')))
        .filter(cells => cells.some(Boolean));

    const transactionRows = projectedRows.filter(cells => !SUMMARY_OR_TOTAL_ROW.test(cells.filter(Boolean).join(' ')));
    if (transactionRows.length > MAX_TABULAR_IMPORT_ROWS) {
        return {
            error: `This ${formatName} statement has ${transactionRows.length} rows, which exceeds the ${MAX_TABULAR_IMPORT_ROWS}-row limit per import. Split the file into smaller date ranges and try again.`,
            sourceRowCount: transactionRows.length,
        };
    }

    const currencyCheck = detectCurrencyColumnIssue(activeLabels, projectedRows, targetCurrency);
    if (currencyCheck.error) {
        return { error: currencyCheck.error, sourceRowCount: transactionRows.length };
    }

    const textLinesForMetadata = records.map(row => display(row.filter(Boolean).join(' ')));
    const { metadata, redact } = statementMetadata(textLinesForMetadata);

    const layoutColumns: LayoutColumn[] = activeLabels.map((label, colIndex) => ({
        label,
        x: colIndex * 100,
        right: colIndex * 100 + 80,
    }));

    const roles = layoutColumns.map(column => columnRole(column.label));
    const pick = (role: ReturnType<typeof columnRole>) => {
        const index = roles.indexOf(role);
        return index < 0 ? undefined : index;
    };
    const transactionDateIndex = layoutColumns.findIndex(column =>
        /^(?:(?:transaction|txn|tran|trans|trn|posting|post|booking) (?:date|dt)|date of transaction)$/i.test(display(column.label)));
    const dateIndex = transactionDateIndex >= 0 ? transactionDateIndex : pick('date') ?? pick('valueDate');
    const debitIndex = pick('debit');
    const creditIndex = pick('credit');
    const amountIndex = pick('amount');
    const directionIndex = pick('direction');

    const mapping: ColumnMapping = {
        date: dateIndex,
        description: pick('description'),
        reference: pick('reference'),
        balance: pick('balance'),
        debit: debitIndex,
        credit: creditIndex,
        amount: amountIndex,
        direction: directionIndex,
        dateOrder: inferSignedDateOrder(projectedRows, dateIndex),
        mode: debitIndex !== undefined || creditIndex !== undefined || amountIndex === undefined
            ? 'separate'
            : directionIndex !== undefined
                ? 'typed'
                : 'signed',
    };

    const headerCurrency = currencyCheck.headerCurrency
        ?? activeLabels.flatMap(label => currencyMarkers(label)).find(marker => marker !== '$' && marker !== '¥')
        ?? activeLabels.flatMap(label => currencyMarkers(label))[0];

    const markedRows = projectedRows.map((cells, rowIndex) => {
        const y = 760 - rowIndex * 14;
        return {
            page: 1,
            line: rowIndex + 1,
            cells,
            cellItems: cells.map((cell, colIndex) => (
                cell ? [{ text: cell, page: 1, x: colIndex * 100, y, width: 10, height: 10 }] : []
            )),
            items: [] as PositionedText[],
            sourceRowId: `p1-r${rowIndex + 1}`,
        };
    });

    const draft: GenericStatementDraft = {
        pages: [metadataLinesForDraft(records, headerIndex, hasHeader)],
        metadata,
        redact,
        headerCurrency,
        layouts: [{
            columns: layoutColumns,
            header: hasHeader
                ? { page: 0, key: layoutColumns.map(column => column.label.toLowerCase()).join('\u0001') }
                : undefined,
            hasHeader,
            width: Math.max(595, layoutColumns.length * 100),
            mapping,
            markedRows,
        }],
    };

    const mismatch = statementCurrencyMismatch(draft, targetCurrency);
    if (mismatch && mismatch !== targetCurrency) {
        return { draft, error: currencyMismatchMessage(mismatch, targetCurrency), sourceRowCount: transactionRows.length };
    }

    try {
        const auto = autoMapStatement(draft, targetCurrency) ?? inferBalancedMapping(draft, targetCurrency);
        if (auto?.statement) {
            return { draft, statement: auto.statement, sourceRowCount: auto.statement.rows.length };
        }
    } catch (error) {
        return {
            draft,
            error: error instanceof Error ? error.message : `Could not read this ${formatName} statement format.`,
            sourceRowCount: transactionRows.length,
        };
    }

    if (hasHeader && !mappingError(mapping) && mapping.mode === 'signed' && mapping.amount !== undefined) {
        const amountTexts = projectedRows.map(cells => cells[mapping.amount!] ?? '').filter(Boolean);
        const hasSignedNegative = amountTexts.some(value => parseMoneyParts(value)?.direction === 'Debit');
        if (hasSignedNegative) {
            try {
                const signedStatement = parseGenericStatement(draft, 0, mapping, targetCurrency);
                if (!signedStatement.rows.some(row => row.amount === 0 || !row.amountDate)) {
                    return { draft, statement: signedStatement, sourceRowCount: signedStatement.rows.length };
                }
            } catch (error) {
                return {
                    draft,
                    error: error instanceof Error ? error.message : `Could not read this ${formatName} statement format.`,
                    sourceRowCount: transactionRows.length,
                };
            }
        }
    }

    if (savedMappings.length) {
        const matched = matchSavedMappings(draft, savedMappings, targetCurrency);
        if (matched.status === 'matched') {
            return { draft, statement: matched.statement, sourceRowCount: matched.statement.rows.length };
        }
    }

    return {
        draft,
        error: `Could not read this ${formatName} statement format automatically. Map the columns manually to continue.`,
        sourceRowCount: transactionRows.length,
    };
}

function expandFixedWidthLine(line: string): string {
    if (!line.includes('\t')) return line;
    let out = '';
    for (const ch of line) {
        if (ch === '\t') {
            const spaces = 8 - (out.length % 8);
            out += ' '.repeat(spaces);
        } else {
            out += ch;
        }
    }
    return out;
}

export function inspectFixedWidthText(
    text: string,
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
): TabularInspectionResult {
    const rawLines = text
        .split(/\r\n|\n|\r/)
        .map(expandFixedWidthLine)
        .filter(line => line.trim() && !FIXED_WIDTH_RULE.test(line));
    if (!rawLines.length) {
        return { error: 'No readable transaction lines were found in this TXT file.', sourceRowCount: 0 };
    }

    const maxChars = Math.max(80, ...rawLines.map(line => line.length));
    const width = Math.max(595, maxChars * 6 + 30);
    const items: PositionedText[] = [];
    for (let index = 0; index < rawLines.length; index++) {
        const line = rawLines[index];
        const y = (rawLines.length - index + 10) * 12;
        const segmentRegex = /\S+(?: \S+)*/g;
        let match: RegExpExecArray | null;
        while ((match = segmentRegex.exec(line)) !== null) {
            const segment = match[0];
            const colStart = match.index;
            items.push({
                text: segment,
                page: 1,
                x: colStart * 6 + 12,
                y,
                width: segment.length * 6,
                height: 10,
                source: 'native',
                position: {
                    x: Math.min(10_000, Math.round((colStart / maxChars) * 10_000)),
                    y: Math.min(10_000, Math.round(((index + 1) / rawLines.length) * 10_000)),
                },
            });
        }
    }

    try {
        const prepared = prepareStatement([items], [width], targetCurrency);
        let statement = prepared.statement;
        if (!statement && prepared.draft && savedMappings.length) {
            const matched = matchSavedMappings(prepared.draft, savedMappings, targetCurrency);
            if (matched.status === 'matched') statement = matched.statement;
        }
        if (statement && statement.rows.length > MAX_TABULAR_IMPORT_ROWS) {
            return {
                error: `This TXT statement has ${statement.rows.length} rows, which exceeds the ${MAX_TABULAR_IMPORT_ROWS}-row limit per import. Split the file into smaller date ranges and try again.`,
                sourceRowCount: statement.rows.length,
            };
        }
        if (statement) {
            return { draft: prepared.draft, statement, sourceRowCount: statement.rows.length };
        }
        return {
            draft: prepared.draft,
            error: 'Could not read this TXT statement format automatically. Map the columns manually to continue.',
            sourceRowCount: rawLines.length,
        };
    } catch (error) {
        if (error instanceof StatementTableError) {
            return { error: 'Could not find a multi-column transaction table in this TXT file.', sourceRowCount: 0 };
        }
        return {
            error: error instanceof Error ? error.message : 'Could not read this TXT statement.',
            sourceRowCount: rawLines.length,
        };
    }
}

export function inspectCsvRecords(
    text: string,
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
): TabularInspectionResult {
    const { delimiter, bodyText } = chooseDetectedDelimiter(text);
    if (delimiter) {
        const records = parseDelimitedRecords(bodyText, delimiter);
        const delimited = inspectTabularRecords(records, targetCurrency, savedMappings, 'CSV');
        if (delimited.statement || delimited.draft) return delimited;
        // If delimiter heuristics only found incidental commas in a fixed-width plaintext report, try fixed-width TXT layout.
        const fixed = inspectFixedWidthText(text, targetCurrency, savedMappings);
        if (fixed.statement || fixed.draft) return fixed;
        return delimited;
    }
    return inspectFixedWidthText(text, targetCurrency, savedMappings);
}

export async function readCsvStatement(
    file: File,
    bankName: string,
    bankCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
): Promise<CsvReadResult> {
    const label = /\.txt$/i.test(file.name) ? 'TXT' : 'CSV';
    if (file.size === 0) throw new Error(`This ${label} file is empty.`);
    if (file.size > MAX_CSV_BYTES) throw new Error(`Choose a ${label} statement under 10 MiB.`);

    const bytes = await file.arrayBuffer();
    const statementHash = await sha256Hex(bytes);
    const text = decodeTextStatement(bytes, label);
    const inspected = inspectCsvRecords(text, bankCurrency, savedMappings);
    const pages: StatementPage[] = [{ page: 1, rotation: 0, status: 'read', source: 'native' }];

    let statement = inspected.statement;
    let error = inspected.error;
    if (statement) {
        const problem = automaticImportProblem({ pages, error }, statement, bankName);
        if (problem) {
            error = problem;
            statement = undefined;
        }
    }

    return {
        statementHash,
        pages,
        draft: inspected.draft,
        statement,
        error,
        sourceRowCount: inspected.sourceRowCount,
    };
}
