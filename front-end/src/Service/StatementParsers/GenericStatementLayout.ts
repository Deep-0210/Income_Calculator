import { PagePosition, ParsedStatement, PositionedText } from '../../Components/Types/StatementImport';
import { containsPagePoint, PageBounds, sameSourceLine } from '../StatementPageGeometry';
import { currencyMarkers, display, groupLines, Line, lineText, parseMoneyParts, statementMetadata } from './StatementText';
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
    cellItems: PositionedText[][];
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
    date: /^(?:date(?: time)?|(?:transaction|txn|tran|trans|posting|posted|booking|book|entry|trade|trn|operation) date(?: time)?|date of transaction|date (?:d operation|operation)|paid on|buchungstag|buchungsdatum|fecha(?: de operacion)?|data (?:da operacao|movimento))$/,
    valueDate: /^(?:(?:value|effective|settlement) date|valuta|wertstellung|date de valeur|fecha valor|data valor)$/,
    description: /^(?:description|transaction description|details|transaction details|txn details|details of transaction|narration|narrative|transaction narrative|particulars|remarks|transaction remarks|notes|memo|payment details|merchant|payee|verwendungszweck|buchungstext|concepto|libelle(?: de l operation)?|descricao|historico)$/,
    reference: /^(?:(?:transaction|txn|tran|chq|cheque|utr|ref|reference)(?: (?:no|number|id|ref|reference))?|chq ref(?: no)?|cheque reference|bank reference)$/,
    debit: /^(?:(?:debit|debits|withdrawal|withdrawals|money out|paid out|outflow|dr)(?: (?:amount|amt))?|amount debited|ausgaben|soll|lastschrift|cargo|debito|saidas?)$/,
    credit: /^(?:(?:credit|credits|deposit|deposits|money in|paid in|inflow|cr)(?: (?:amount|amt))?|amount credited|einnahmen|haben|gutschrift|abono|credito|entradas?)$/,
    amount: /^(?:(?:(?:signed|transaction|txn|net) )?(?:amount|amt)|betrag|umsatz|montant|importe|valor)$/,
    direction: /^(?:type|transaction type|txn type|direction|dr cr|cr dr|d c|c d|debit credit|credit debit|indicator|transaction indicator)$/,
    balance: /^(?:(?:(?:running|available|closing|current|account|ledger) )?balance|saldo|kontostand|solde)$/,
};

const amountRoles = new Set<ColumnRole | undefined>(['amount', 'balance', 'debit', 'credit']);
const heading = (value: string) => display(value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\([^)]*\)|\b(?:dd|mm|yyyy|yy)(?:\s*[/.-]\s*(?:dd|mm|yyyy|yy)){1,2}\b/g, ' ')
    .replace(/\b(?:inr|rs|usd|eur|gbp|aed|cad|aud|sgd|chf|jpy|kwd|nzd|cny|hkd|sar|qar|zar|bhd|omr)\b|(?:us|ca|au?|s)?\$|[₹€£¥]/g, ' ').replace(/[^a-z]+/g, ' '));
function extractHeaderCurrency(columns: LayoutColumn[]): string | undefined {
    const markers = columns.filter(column => amountRoles.has(columnRole(column.label)))
        .flatMap(column => currencyMarkers(column.label));
    return markers.find(marker => marker !== '$' && marker !== '¥') ?? markers[0];
}
export const columnRole = (value: string) => (Object.keys(labels) as ColumnRole[]).find(key => labels[key].test(heading(value)));
const headerKey = (columns: LayoutColumn[]) => columns.map(column => column.label.toLowerCase()).join('\u0001');
const numeric = (value: string) => /\d/.test(parseMoneyParts(value)?.number ?? '');
const rightEdge = (item: PositionedText) => item.x + item.width;
const fallbackWidth = (lines: Line[]) => Math.max(595, ...lines.flatMap(line => line.items.map(item => rightEdge(item) + 25)));
const descriptionEndRoles = new Set<ColumnRole | undefined>([...amountRoles, 'reference', 'direction']);

function columnBoundaries(columns: LayoutColumn[]) {
    return columns.slice(1).map((column, index) => {
        const previous = columns[index];
        const midpoint = (Math.min(previous.right, column.x) + column.x) / 2;
        const descriptionEnd = columnRole(previous.label) === 'description' && descriptionEndRoles.has(columnRole(column.label));
        // Text can extend past a short description heading. Amounts keep their original alignment boundary.
        return { midpoint, text: descriptionEnd ? Math.max(midpoint, column.x - 3) : midpoint };
    });
}

function readCells(line: Line, boundaries: ReturnType<typeof columnBoundaries>) {
    const cellItems: PositionedText[][] = Array.from({ length: boundaries.length + 1 }, () => []);
    for (const item of line.items) {
        const text = display(item.text);
        const value = numeric(text) || looksLikeDate(text);
        const valueColumn = value || /^(?:[$€£¥₹+−–—()-]|DR|CR)$/i.test(text)
            || (/^(?:[a-z]{2,3}\.?|[a-z]{1,2}\$)$/i.test(text) && currencyMarkers(text).length > 0);
        const position = value ? item.x + Math.min(item.width / 2, 26) : item.x;
        const boundary = valueColumn ? 'midpoint' : 'text';
        let column = 0;
        while (column < boundaries.length && position >= boundaries[column][boundary]) column++;
        cellItems[column].push(item);
    }
    return { cells: cellItems.map(items => display(items.map(item => item.text).join(' '))), cellItems };
}

export function columnAnchor(items: PositionedText[]) {
    return items.find(item => item.locator) ?? items.find(item => item.position) ?? items[0];
}

export function readLayoutRows(draft: GenericStatementDraft, layoutIndex: number): LayoutRow[] {
    const layout = draft.layouts[layoutIndex];
    if (!layout) return [];
    if (layout.markedRows) return layout.markedRows;
    return draft.pages.flatMap((lines, page) => {
        let matching: { columns: LayoutColumn[]; bottom: number } | undefined;
        if (layout.header) {
            const headers = lines.flatMap((_, index) => headersAt(lines, index));
            matching = matchingHeader(layout, headers);
            if (!matching && headers.some(header => isTransactionHeader(header.columns))) return [];
        }
        const columns = matching?.columns ?? layout.columns;
        const boundaries = columnBoundaries(columns);
        return lines.flatMap((line, index) => {
            if (matching && index <= matching.bottom) return [];
            if (layout.header && page < layout.header.page) return [];
            return [{ page: page + 1, line: index + 1, ...readCells(line, boundaries), items: line.items }];
        });
    });
}

function matchingHeader(layout: TableLayout, headers: ReturnType<typeof headersAt>) {
    return headers.find(header => headerKey(header.columns) === layout.header?.key)
        ?? headers.find(header => isTransactionHeader(header.columns) && equivalentColumns(layout.columns, header.columns));
}

export function hasLayoutHeaderOnPage(draft: GenericStatementDraft, layoutIndex: number, page: number) {
    const lines = draft.pages[page - 1];
    return Boolean(matchingHeader(draft.layouts[layoutIndex], lines.flatMap((_, index) => headersAt(lines, index))));
}

function equivalentColumns(expected: LayoutColumn[], detected: LayoutColumn[]) {
    if (expected.length !== detected.length) return false;
    const roles = expected.map(column => columnRole(column.label));
    return expected.every((column, index) => {
        const role = roles[index];
        if (!role || roles.indexOf(role) !== roles.lastIndexOf(role)) return heading(column.label) === heading(detected[index].label);
        return role === columnRole(detected[index].label);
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
    const mapping = mappedColumns(columns);
    const boundaries = columnBoundaries(columns);
    const prior = Object.entries(previous?.evidence ?? {}).filter(([id, evidence]) => (
        id.startsWith(`p${area.page}-`) && !id.includes('-m') && evidence.position
    ));
    const used = new Set<string>();
    const rows = body.map(line => {
        const read = readCells(line, boundaries);
        const date = mapping.date ?? read.cells.findIndex(looksLikeDate);
        const anchor = columnAnchor(read.cellItems[date] ?? []) ?? line.items.find(item => looksLikeDate(item.text)) ?? line.items[0];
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
            page: area.page, line: line.number, ...read, items: line.items,
            sourceRowId, sourcePosition: known?.[1].position ?? point,
        };
    });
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
    const columns: LayoutColumn[] = [];
    for (const item of line.items) {
        const label = display(item.text);
        const right = rightEdge(item);
        const previous = columns.at(-1);
        // Rejoin trailing currency symbol/paren punctuation split by embedded currency glyphs (e.g. "Amount(" + ")").
        if (previous && /^[)₹$€£¥]+$/.test(label) && item.x - previous.right <= 14) {
            previous.label = `${previous.label}${label}`;
            previous.right = Math.max(previous.right, right);
        } else {
            columns.push({ label, x: item.x, right });
        }
    }
    return columns;
}

function mergeHeaderRow(topColumns: LayoutColumn[], bottomColumns: LayoutColumn[], allowStaggered = false) {
    const matched = new Set<LayoutColumn>();
    const combined = topColumns.map(column => {
        const columnCenter = (column.x + column.right) / 2;
        const aligned = bottomColumns.find(item => {
            if (matched.has(item)) return false;
            const itemCenter = (item.x + item.right) / 2;
            const overlap = Math.min(item.right, column.right) - Math.max(item.x, column.x);
            const minWidth = Math.min(item.right - item.x, column.right - column.x);
            return Math.abs(item.x - column.x) <= 10
                || Math.abs(itemCenter - columnCenter) <= 12
                || overlap > Math.min(7, minWidth * 0.5);
        });
        if (!aligned) return column;
        matched.add(aligned);
        return { label: `${column.label} ${aligned.label}`, x: Math.min(column.x, aligned.x), right: Math.max(column.right, aligned.right) };
    });
    if (!matched.size && !allowStaggered) return undefined;
    combined.push(...bottomColumns.filter(column => !matched.has(column)));
    return combined.sort((a, b) => a.x - b.x);
}

function headersAt(lines: Line[], index: number) {
    const top = lines[index];
    const hasData = (line: Line) => line.items.some(item => looksLikeDate(item.text) || numeric(item.text));
    if (hasData(top)) return [];
    const topColumns = headerColumns(top);
    const options = [{ columns: topColumns, bottom: index }];
    const second = lines[index + 1];
    if (!second || top.y - second.y > 17 || hasData(second)) return options;
    const tightPair = top.y - second.y <= 12 && topColumns.length >= 2 && second.items.length >= 2;
    const twoLine = mergeHeaderRow(topColumns, headerColumns(second), tightPair);
    if (twoLine) options.push({ columns: twoLine, bottom: index + 1 });
    const third = lines[index + 2];
    if (twoLine && third && second.y - third.y <= 17 && !hasData(third)) {
        const tightThird = second.y - third.y <= 12 && third.items.length >= 2;
        const threeLine = mergeHeaderRow(twoLine, headerColumns(third), tightThird);
        if (threeLine) options.push({ columns: threeLine, bottom: index + 2 });
    }
    return options;
}

export function hasColumnHeader(items: PositionedText[]) {
    const lines = groupLines(items);
    return lines.some((_, index) => headersAt(lines, index).some(({ columns }) => isTransactionHeader(columns)));
}

function isTransactionHeader(columns: LayoutColumn[]) {
    if (columns.length < 2 || columns.length > 14) return false;
    const roles = columns.map(column => columnRole(column.label));
    return (roles.includes('date') || roles.includes('valueDate'))
        && roles.some(role => role === 'debit' || role === 'credit' || role === 'amount');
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
        const score = ((hasDate && hasAmount ? 20 : 0) + roles.filter(Boolean).length) * 10 - (bottom - index);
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
