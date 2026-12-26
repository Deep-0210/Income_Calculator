import { PagePosition, ParsedStatement, PositionedText } from '../../Components/Types/StatementImport';
import { containsPagePoint, PageBounds, sameSourceLine } from '../StatementPageGeometry';
import { display, groupLines, Line, lineText, money, statementMetadata } from './StatementText';
import { dateOrderEvidence, DateOrder, looksLikeDate } from './GenericStatementDates';

export type ColumnRole = 'date' | 'valueDate' | 'description' | 'reference' | 'debit' | 'credit' | 'amount' | 'direction' | 'balance';
type AmountMode = 'separate' | 'typed' | 'signed';

export interface ColumnMapping {
    date?: number;
    description?: number;
    reference?: number;
    debit?: number;
    credit?: number;
    amount?: number;
    direction?: number;
    balance?: number;
    mode: AmountMode;
    dateOrder?: DateOrder;
}

export interface LayoutColumn {
    label: string;
    x: number;
    right: number;
}

export interface TableLayout {
    columns: LayoutColumn[];
    header?: { page: number; key: string };
    hasHeader: boolean;
    width: number;
    mapping: ColumnMapping;
    markedRows?: LayoutRow[];
}

type LayoutRow = {
    page: number;
    line: number;
    cells: string[];
    items: PositionedText[];
    sourceRowId?: string;
    sourcePosition?: PagePosition;
};

export interface GenericStatementDraft {
    pages: Line[][];
    layouts: TableLayout[];
    metadata: ReturnType<typeof statementMetadata>['metadata'];
    redact: (text: string) => string;
    headerCurrency?: string;
    markedPage?: number;
}

export interface MarkedTableArea {
    page: number;
    bounds: PageBounds;
    header: PagePosition | null;
}

const labels: Record<ColumnRole, RegExp> = {
    date: /^(?:date(?: time)?|(?:transaction|txn|tran|trans|posting|posted|booking|book|entry|trade|trn) date(?: time)?|date of transaction|paid on)$/,
    valueDate: /^(?:value|effective|settlement) date$/,
    description: /^(?:description|transaction description|details|transaction details|txn details|details of transaction|narration|narrative|particulars|remarks|transaction remarks|notes|memo|payment details|merchant|payee)$/,
    reference: /^(?:(?:transaction|txn|tran|chq|cheque|utr|ref|reference)(?: (?:no|number|id|ref|reference))?|chq ref(?: no)?|cheque reference|bank reference)$/,
    debit: /^(?:(?:debit|debits|withdrawal|withdrawals|money out|paid out|outflow|dr)(?: (?:amount|amt))?|amount debited)$/,
    credit: /^(?:(?:credit|credits|deposit|deposits|money in|paid in|inflow|cr)(?: (?:amount|amt))?|amount credited)$/,
    amount: /^(?:(?:signed|transaction|txn|net) )?(?:amount|amt)$/,
    direction: /^(?:type|transaction type|txn type|direction|dr cr|cr dr|d c|c d|debit credit|credit debit|indicator|transaction indicator)$/,
    balance: /^(?:(?:running|available|closing|current|account|ledger) )?balance$/,
};

const currencyTag = /(?:([€£¥$])|\b(INR|USD|EUR|GBP|AED|CAD|AUD|SGD|CHF|JPY|KWD|NZD|CNY|HKD|SAR|QAR|ZAR|BHD|OMR)\b)/i;
const currencyColumnHeader = /\b(?:amount|amt|balance|debit|credit|withdrawal|deposit)\b/i;
const heading = (value: string) => display(value.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(?:inr|rs|usd|eur|gbp|aed|cad|aud|sgd|chf|jpy|kwd)\b|[₹$€£¥]/g, ' ').replace(/[^a-z]+/g, ' '));
function extractHeaderCurrency(columns: LayoutColumn[]): string | undefined {
    for (const column of columns) {
        if (!currencyColumnHeader.test(column.label)) continue;
        const match = currencyTag.exec(column.label);
        if (!match) continue;
        if (match[2]) return match[2].toUpperCase();
        if (match[1] === '$') return 'USD';
        if (match[1] === '€') return 'EUR';
        if (match[1] === '£') return 'GBP';
        if (match[1] === '¥') return 'JPY';
    }
    return undefined;
}
export const columnRole = (value: string) => (Object.keys(labels) as ColumnRole[]).find(key => labels[key].test(heading(value)));
const headerKey = (columns: LayoutColumn[]) => columns.map(column => column.label.toLowerCase()).join('\u0001');
const numeric = (value: string) => money(value, 'balance', 'KWD') !== undefined || /^(?:\(?[-+−]?(?:[$€£¥]|Rs\.?|₹)?\s*[\d,.]+(?:\s*\(?[DC]R\)?)?\)?)$/i.test(value.trim());
const rightEdge = (item: PositionedText) => item.x + item.width;
const fallbackWidth = (lines: Line[]) => Math.max(595, ...lines.flatMap(line => line.items.map(item => rightEdge(item) + 25)));

export function readCells(line: Line, columns: LayoutColumn[]) {
    const boundaries = columns.slice(1).map((column, index) => {
        const previous = columns[index];
        // Use column gaps when available, otherwise use the distance between the starts.
        return (Math.min(previous.right, column.x) + column.x) / 2;
    });
    const cells: string[][] = columns.map(() => []);
    for (const item of line.items) {
        const text = display(item.text);
        const position = numeric(text) || looksLikeDate(text) ? item.x + Math.min(item.width / 2, 26) : item.x;
        let column = 0;
        while (column < boundaries.length && position >= boundaries[column]) column++;
        cells[column].push(text);
    }
    return cells.map(parts => display(parts.join(' ')));
}

export function readLayoutRows(draft: GenericStatementDraft, layoutIndex: number): LayoutRow[] {
    const layout = draft.layouts[layoutIndex];
    if (!layout) return [];
    if (layout.markedRows) return layout.markedRows;
    return draft.pages.flatMap((lines, page) => {
        let matching: { columns: LayoutColumn[]; bottom: number } | undefined;
        if (layout.header) for (let index = 0; index < lines.length && !matching; index++) {
            matching = headersAt(lines, index).find(header => headerKey(header.columns) === layout.header?.key);
        }
        const columns = matching?.columns ?? layout.columns;
        return lines.flatMap((line, index) => {
            if (matching && index <= matching.bottom) return [];
            if (layout.header && page < layout.header.page) return [];
            return [{ page: page + 1, line: index + 1, cells: readCells(line, columns), items: line.items }];
        });
    });
}

function markedLines(items: PositionedText[], bounds: PageBounds) {
    return groupLines(items).flatMap((line, index) => {
        const inside = line.items.filter(item => item.position && containsPagePoint(bounds, item.position));
        return inside.length ? [{
            y: line.y, items: inside, number: index + 1, wholeLine: inside.length === line.items.length,
        }] : [];
    });
}

export function markedHeaderOptions(items: PositionedText[], bounds: PageBounds, redact: GenericStatementDraft['redact']) {
    return markedLines(items, bounds).filter(line => line.items.length >= 2).slice(0, 40).map(line => ({
        position: line.items[0].position!, label: redact(lineText(line)).slice(0, 150),
    }));
}

function dateOrderFor(mapping: ColumnMapping, columns: LayoutColumn[], rows: LayoutRow[]) {
    const date = mapping.date;
    if (date === undefined) return;
    const evidence = rows.map(row => dateOrderEvidence(row.cells[date]));
    const label = columns[date].label;
    const dayFirst = evidence.includes('day-first');
    const monthFirst = evidence.includes('month-first');
    if (/\bdd\s*[/.-]\s*mm\b/i.test(label)) mapping.dateOrder = 'day-first';
    else if (/\bmm\s*[/.-]\s*dd\b/i.test(label)) mapping.dateOrder = 'month-first';
    else if (dayFirst !== monthFirst) mapping.dateOrder = dayFirst ? 'day-first' : 'month-first';
    else if (!dayFirst && !evidence.includes('ambiguous')) mapping.dateOrder = 'as-written';
}

export function markedTableDraft(
    items: PositionedText[],
    area: MarkedTableArea,
    rotation: number,
    details: ReturnType<typeof statementMetadata>,
    previous: Pick<ParsedStatement, 'evidence'> | undefined,
    pageWidth?: number,
): GenericStatementDraft {
    const lines = markedLines(items, area.bounds);
    if (!lines.length) throw new Error('No readable text was found in this area. Select a larger area or retry the page.');
    const headerPoint = area.header;
    const headerIndex = headerPoint
        ? lines.findIndex(line => line.items.some(item => item.position && sameSourceLine(item.position, headerPoint, rotation))) : -1;
    if (headerPoint && headerIndex < 0) throw new Error('The marked header could not be found. Select the header again.');
    const body = lines.slice(headerIndex + 1);
    if (!body.length) throw new Error('Include at least one transaction below the header.');
    const columns = headerIndex < 0 ? sampleColumns(body) : headerColumns(lines[headerIndex]);
    if (columns.length < 2 || columns.length > 14) {
        throw new Error('Choose a header with 2 to 14 readable columns, or use numbered columns from the selected rows.');
    }
    const prior = Object.entries(previous?.evidence ?? {}).filter(([id, evidence]) => (
        id.startsWith(`p${area.page}-`) && !id.includes('-m') && evidence.position
    ));
    const used = new Set<string>();
    const rows = body.map(line => {
        const anchor = line.items.find(item => looksLikeDate(item.text)) ?? line.items[0];
        const known = prior.find(([id, evidence]) => !used.has(id) && line.items.some(item => (
            item.position && sameSourceLine(item.position, evidence.position!, rotation)
        )));
        const point = anchor.position!;
        const physicalId = `p${area.page}-o${point.y}-${point.x}`;
        const candidate = known?.[0] ?? anchor.locator
            ?? (line.wholeLine && rotation === 0 ? `p${area.page}-r${line.number}` : physicalId);
        const sourceRowId = used.has(candidate) ? physicalId : candidate;
        if (used.has(sourceRowId)) throw new Error('Some lines overlap in the marked area. Select one table at a time or retry the page.');
        used.add(sourceRowId);
        return {
            page: area.page, line: line.number, cells: readCells(line, columns), items: line.items,
            sourceRowId, sourcePosition: known?.[1].position ?? point,
        };
    });
    const mapping = mappedColumns(columns);
    dateOrderFor(mapping, columns, rows);
    const pages = Array.from({ length: area.page }, (_unused, index) => index === area.page - 1 ? body : []);
    return {
        ...details, pages, markedPage: area.page,
        headerCurrency: extractHeaderCurrency(columns),
        layouts: [{
            columns,
            hasHeader: Boolean(headerPoint),
            width: pageWidth ?? fallbackWidth(body),
            mapping,
            markedRows: rows,
        }],
    };
}

function mappedColumns(columns: LayoutColumn[]): ColumnMapping {
    const roles = columns.map(column => columnRole(column.label));
    const pick = (kind: ColumnRole) => {
        const index = roles.indexOf(kind);
        return index < 0 ? undefined : index;
    };
    const debit = pick('debit');
    const credit = pick('credit');
    const amount = pick('amount');
    const direction = pick('direction');
    const transactionDate = columns.findIndex(column => /^(?:(?:transaction|txn|tran|trans|trn) date(?: time)?|date of transaction)$/.test(heading(column.label)));
    return {
        date: transactionDate >= 0 ? transactionDate : pick('date') ?? pick('valueDate'),
        description: pick('description'), reference: pick('reference'), balance: pick('balance'),
        debit, credit, amount, direction,
        mode: debit !== undefined || credit !== undefined || amount === undefined ? 'separate' : direction !== undefined ? 'typed' : 'signed',
    };
}

function headerColumns(line: Line) {
    return line.items.map(item => ({ label: display(item.text), x: item.x, right: rightEdge(item) }));
}

function headersAt(lines: Line[], index: number) {
    const top = lines[index];
    const hasData = (line: Line) => line.items.some(item => looksLikeDate(item.text) || numeric(item.text));
    if (hasData(top)) return [];
    const topColumns = headerColumns(top);
    const options = [{ columns: topColumns, bottom: index }];
    const below = lines[index + 1];
    if (!below || top.y - below.y > 17 || hasData(below)) return options;
    const bottomColumns = headerColumns(below);
    const matched = new Set<LayoutColumn>();
    const combined = topColumns.map(column => {
        const aligned = bottomColumns.find(item => !matched.has(item) && (
            Math.abs(item.x - column.x) <= 10 || Math.min(item.right, column.right) - Math.max(item.x, column.x) > 7
        ));
        if (!aligned) return column;
        matched.add(aligned);
        return { label: `${column.label} ${aligned.label}`, x: Math.min(column.x, aligned.x), right: Math.max(column.right, aligned.right) };
    });
    if (matched.size > 0) {
        combined.push(...bottomColumns.filter(column => !matched.has(column)));
        options.push({ columns: combined.sort((a, b) => a.x - b.x), bottom: index + 1 });
    }
    return options;
}

function sampleColumns(lines: Line[]) {
    const candidates = lines.filter(line => line.items.some(item => looksLikeDate(item.text)) && line.items.some(item => numeric(item.text)));
    if (!candidates.length) return [];
    const template = [...candidates.slice(0, 80)].sort((a, b) => b.items.length - a.items.length)[0];
    const columns = headerColumns(template).slice(0, 14);
    for (const line of candidates.slice(0, 80)) {
        for (const item of line.items) {
            if (!numeric(item.text) || columns.some(column => Math.min(Math.abs(column.x - item.x), Math.abs(column.right - rightEdge(item))) < 16)) continue;
            if (columns.length < 14) columns.push({ label: '', x: item.x, right: rightEdge(item) });
        }
    }
    return columns.sort((a, b) => a.x - b.x).map((column, index) => ({ ...column, label: `Column ${index + 1}` }));
}

export function inspectGenericStatement(pages: PositionedText[][], pageWidths?: number[]): GenericStatementDraft {
    const lines = pages.map(groupLines);
    const { metadata, redact } = statementMetadata(lines.flatMap(page => page.map(lineText)));
    const layouts: TableLayout[] = [];
    const headerKeys = new Set<string>();
    const firstData = lines.map(page => page.findIndex(line => line.items.some(item => looksLikeDate(item.text)) && line.items.some(item => numeric(item.text))));
    const headers = lines.flatMap((page, pageIndex) => page.flatMap((_line, index) => headersAt(page, index).flatMap(({ columns, bottom }) => {
        if (columns.length < 2 || columns.length > 14) return [];
        const roles = columns.map(column => columnRole(column.label));
        const hasDate = roles.includes('date') || roles.includes('valueDate');
        const hasAmount = roles.some(value => value === 'debit' || value === 'credit' || value === 'amount');
        const nearby = firstData[pageIndex] > bottom && firstData[pageIndex] - bottom <= 3;
        if (!(hasDate && hasAmount) && !(nearby && columns.length >= 3)) return [];
        const score = (hasDate && hasAmount ? 20 : 0) + roles.filter(Boolean).length;
        return [{ columns, key: headerKey(columns), page: pageIndex, score, headerCurrency: extractHeaderCurrency(columns) }];
    }))).sort((a, b) => b.score - a.score);
    for (const header of headers) {
        if (layouts.length >= 5) break;
        if (headerKeys.has(header.key)) continue;
        headerKeys.add(header.key);
        layouts.push({
            columns: header.columns,
            header: { page: header.page, key: header.key },
            hasHeader: true,
            width: pageWidths?.[header.page] ?? fallbackWidth(lines[header.page]),
            mapping: mappedColumns(header.columns),
        });
    }
    const columns = sampleColumns(lines.flat().slice(0, 1000));
    if (columns.length >= 2) {
        layouts.push({
            columns,
            hasHeader: false,
            width: pageWidths?.[0] ?? fallbackWidth(lines.flat()),
            mapping: { mode: 'separate' },
        });
    }
    const draft = { pages: lines, layouts, metadata, redact, headerCurrency: headers.find(header => header.headerCurrency)?.headerCurrency };
    for (const [index, layout] of layouts.entries()) {
        if (layout.mapping.date !== undefined) dateOrderFor(layout.mapping, layout.columns, readLayoutRows(draft, index));
    }
    return draft;
}
