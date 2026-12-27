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
    allPages?: boolean;
}

export interface MarkedExtraPage {
    page: number;
    items: PositionedText[];
    rotation: number;
}

const labels: Record<ColumnRole, RegExp> = {
    date: /^(?:date(?: time)?|(?:transaction|txn|tran|trans|posting|posted|post|booking|book|entry|trade|trn|operation|completed|started|created|settled?) (?:date|dt)(?: time)?|txn dt|tran dt|trans dt|post dt|date (?:of )?(?:transaction|txn|operation)|date d operation|paid on|buchungstag|buchungsdatum|boekingsdatum|datum|fecha(?: de operacion)?|data(?: da operacao| movimento)?)$/,
    valueDate: /^(?:(?:value|effective|settlement|val) (?:date|dt)|valuta|wertstellung|date de valeur|fecha valor|data valor|valutadatum)$/,
    description: /^(?:description|transaction description|details|transaction details|txn details|details of transaction|narration|narrative|transaction narrative|particulars|remarks|transaction remarks|notes|memo|payment details|merchant|merchant name|payee|counterparty|beneficiary|omschrijving|naam omschrijving|verwendungszweck|buchungstext|empfanger|auftraggeber|concepto|libelle(?: de l operation)?|descricao|historico|descrizione)$/,
    reference: /^(?:(?:transaction|txn|tran|chq|cheque|check|utr|rrn|ref|reference|doc|document|voucher)(?: (?:no|num|number|id|ref|reference))?|chq ref(?: no)?|cheque reference|bank reference|check ref|utr|rrn)$/,
    debit: /^(?:(?:debit|debits|withdrawal|withdrawals|withdrawn|money out|paid out|outflow|dr|spent|charge|charges|expense|payments?)(?: (?:amount|amt|total))?|(?:withdrawal|debit) (?:amt|amount)|amount debited|paid|af|ausgaben|soll|lastschrift|belastung|cargo|debito|saidas?|addebiti)$/,
    credit: /^(?:(?:credit|credits|deposit|deposits|deposited|money in|paid in|inflow|cr|received|income)(?: (?:amount|amt|total))?|(?:deposit|credit) (?:amt|amount)|amount credited|bij|einnahmen|haben|gutschrift|abono|credito|entradas?|accrediti)$/,
    amount: /^(?:(?:(?:signed|transaction|txn|net|total|billing|settlement) )?(?:amount|amt)|betrag|umsatz|montant|importe|valor|bedrag|importo)$/,
    direction: /^(?:type|transaction type|txn type|direction|dr cr|cr dr|d c|c d|debit credit|credit debit|indicator|transaction indicator|af bij|soll haben)$/,
    balance: /^(?:(?:(?:running|available|closing|current|account|ledger|ending|new) )?(?:balance|bal)|closing bal|running bal|ending bal|saldo|kontostand|solde)$/,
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
const descriptionEndRoles = new Set<ColumnRole | undefined>([...amountRoles, 'reference', 'direction', 'valueDate']);
const valuePrefix = /^(?:[$€£¥₹+−–—()-]|DR|CR|(?:us|ca|au?|s)?\$)$/i;
const pageCounterPattern = /\bpage\s*(?:no\.?\s*[:.]?)?\s*\d+(?:\s*(?:of|\/)\s*\d+)?\b/gi;
const pageSlashPattern = /\b\d+\s*(?:of|\/)\s*\d+\s*pages?\b/gi;
const explicitChromeLine = /^(?:page\s*(?:no\.?\s*[:.]?)?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|this is a computer generated statement\b.*)$/i;

function columnBoundaries(columns: LayoutColumn[]) {
    return columns.slice(1).map((column, index) => {
        const previous = columns[index];
        const midpoint = (Math.min(previous.right, column.x) + column.x) / 2;
        const descriptionEnd = columnRole(previous.label) === 'description' && descriptionEndRoles.has(columnRole(column.label));
        // Text can extend past a short description heading. Amounts keep their original alignment boundary.
        return { midpoint, text: descriptionEnd ? Math.max(midpoint, column.x - 3) : midpoint };
    });
}

function refinedBoundaries(columns: LayoutColumn[], sampleLines: Line[]) {
    const boundaries = columnBoundaries(columns);
    if (!sampleLines.length || columns.length < 2) return boundaries;

    const roles = columns.map(column => columnRole(column.label));
    const dataLines = sampleLines
        .filter(line => line.items.length >= 2 && line.items.some(item => looksLikeDate(display(item.text)) || numeric(display(item.text))))
        .slice(0, 120);
    if (!dataLines.length) return boundaries;

    for (let i = 0; i < boundaries.length; i++) {
        const leftCol = columns[i];
        const rightCol = columns[i + 1];
        const prevX = i === 0 ? 0 : boundaries[i - 1].midpoint;
        const nextLimit = i + 2 < columns.length ? columns[i + 2].x - 2 : Infinity;
        const midpoint = boundaries[i].midpoint;

        // Centered date headers (e.g. HDFC Date / Narration) can put body narration left of header midpoint.
        if (roles[i] === 'date' || roles[i] === 'valueDate') {
            let maxDateRight = -Infinity;
            let minNextX = Infinity;
            let matches = 0;
            for (const line of dataLines) {
                const dateIndex = line.items.findIndex(item => {
                    const text = display(item.text);
                    if (!looksLikeDate(text)) return false;
                    const center = item.x + Math.min(item.width / 2, 26);
                    return item.x >= prevX - 4 && center < rightCol.x + 12
                        && (i === 0 || Math.abs(center - (leftCol.x + leftCol.right) / 2) <= Math.abs(center - (columns[i - 1].x + columns[i - 1].right) / 2) + 8);
                });
                if (dateIndex < 0) continue;
                const dateItem = line.items[dateIndex];
                const dateRight = rightEdge(dateItem);
                const nextItem = line.items[dateIndex + 1];
                if (nextItem && nextItem.x > dateRight + 0.5 && nextItem.x < midpoint && nextItem.x <= rightCol.right + 16) {
                    maxDateRight = Math.max(maxDateRight, dateRight);
                    minNextX = Math.min(minNextX, nextItem.x);
                    matches++;
                }
            }
            if (matches >= 1 && maxDateRight > 0 && minNextX < Infinity && maxDateRight < minNextX - 0.5) {
                const gutter = (maxDateRight + minNextX) / 2;
                if (gutter < boundaries[i].midpoint) {
                    boundaries[i] = {
                        midpoint: gutter,
                        text: Math.min(boundaries[i].text, gutter),
                    };
                }
            }
        }

        // Wide gaps before right-aligned value/amount/balance columns can pull trailing description numbers out of description.
        if ((amountRoles.has(roles[i + 1]) || roles[i + 1] === 'valueDate') && !amountRoles.has(roles[i]) && roles[i] !== 'date' && roles[i] !== 'valueDate') {
            let minRightX = Infinity;
            let rightMatches = 0;
            const searchFloor = Math.max(leftCol.right + 2, boundaries[i].midpoint - 25);
            const searchCeiling = Math.min(nextLimit, rightCol.right + 18);
            const expectsDate = roles[i + 1] === 'valueDate';

            for (const line of dataLines) {
                if (!line.items.some(item => looksLikeDate(display(item.text)))) continue;
                for (let k = 0; k < line.items.length; k++) {
                    const item = line.items[k];
                    const text = display(item.text);
                    if (expectsDate ? !looksLikeDate(text) : !numeric(text)) continue;
                    const r = rightEdge(item);
                    const alignedWithCol = item.x >= rightCol.x - 42 && r <= searchCeiling
                        && (item.x >= rightCol.x - 16 || Math.abs(r - rightCol.right) <= 18);
                    if (!alignedWithCol || item.x < searchFloor) continue;

                    let leftEdge = item.x;
                    if (!expectsDate) {
                        const prevItem = k > 0 ? line.items[k - 1] : undefined;
                        if (prevItem && valuePrefix.test(display(prevItem.text)) && item.x - rightEdge(prevItem) <= 14 && prevItem.x >= leftCol.right + 2) {
                            leftEdge = prevItem.x;
                        }
                    }
                    minRightX = Math.min(minRightX, leftEdge);
                    rightMatches++;
                }
            }

            if (rightMatches >= 1 && minRightX < Infinity) {
                let maxPrefixRight = -Infinity;
                for (const line of dataLines) {
                    for (const item of line.items) {
                        const r = rightEdge(item);
                        if (item.x >= prevX && r < minRightX - 1 && r < rightCol.x - 18) {
                            if ((!numeric(display(item.text)) && !looksLikeDate(display(item.text))) || r < rightCol.x - 36) {
                                maxPrefixRight = Math.max(maxPrefixRight, r);
                            }
                        }
                    }
                }
                const safeFloor = Math.max(leftCol.right, maxPrefixRight > 0 ? maxPrefixRight + 2 : leftCol.right);
                const targetMid = Math.min(rightCol.x - 6, minRightX - 4);
                if (targetMid > boundaries[i].midpoint && targetMid >= safeFloor) {
                    boundaries[i] = {
                        midpoint: targetMid,
                        text: Math.max(boundaries[i].text, targetMid),
                    };
                } else if (minRightX < boundaries[i].midpoint && maxPrefixRight > 0 && maxPrefixRight < minRightX - 1) {
                    const gutter = (maxPrefixRight + minRightX) / 2;
                    boundaries[i] = {
                        midpoint: gutter,
                        text: Math.max(Math.min(boundaries[i].text, minRightX - 2), gutter),
                    };
                }
            }
        }
    }
    return boundaries;
}

function repeatedEnvelopeSet(pages: Line[][]): Set<Line> {
    const repeated = new Set<Line>();
    if (pages.length < 2) return repeated;

    const byText = new Map<string, { page: number; line: Line }[]>();
    pages.forEach((lines, page) => {
        for (const line of lines) {
            const text = display(lineText(line));
            if (!text) continue;
            if (explicitChromeLine.test(text)) {
                repeated.add(line);
                continue;
            }
            const hasDate = line.items.some(item => looksLikeDate(display(item.text)));
            const hasMoney = line.items.some(item => /\d+[.,]\d{2}\b/.test(display(item.text)));
            if (hasDate && hasMoney && !/\b(?:page\s*(?:no\.?)?\s*\d+|statement\s+(?:period|date|from)|from\s*[:]\s*\d)/i.test(text)) {
                continue;
            }
            const fingerprint = text.toLowerCase().replace(pageCounterPattern, 'page #').replace(pageSlashPattern, '# pages');
            const list = byText.get(fingerprint) ?? [];
            list.push({ page, line });
            byText.set(fingerprint, list);
        }
    });

    for (const entries of byText.values()) {
        if (entries.length < 2) continue;
        for (const entry of entries) {
            const hasPeerAtSameY = entries.some(other => other.page !== entry.page && Math.abs(other.line.y - entry.line.y) <= 12);
            if (hasPeerAtSameY) repeated.add(entry.line);
        }
    }
    return repeated;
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
    const repeatedChrome = repeatedEnvelopeSet(draft.pages);
    const matchesPerPage = draft.pages.map(lines => {
        if (!layout.header) return undefined;
        const headers = lines.flatMap((_, index) => headersAt(lines, index));
        return { matching: matchingHeader(layout, headers), headers };
    });
    const sampleLines = draft.pages.flatMap((lines, page) => {
        if (layout.header && page < layout.header.page) return [];
        const entry = matchesPerPage[page];
        if (entry && !entry.matching && entry.headers.some(header => isTransactionHeader(header.columns))) return [];
        const start = entry?.matching ? entry.matching.bottom + 1 : 0;
        return lines.slice(start).filter(line => !repeatedChrome.has(line));
    });
    const globalBoundaries = refinedBoundaries(layout.columns, sampleLines);

    return draft.pages.flatMap((lines, page) => {
        const entry = matchesPerPage[page];
        const matching = entry?.matching;
        if (layout.header && !matching && entry?.headers.some(header => isTransactionHeader(header.columns))) return [];
        const boundaries = matching ? refinedBoundaries(matching.columns, sampleLines) : globalBoundaries;
        return lines.flatMap((line, index) => {
            if (matching && index <= matching.bottom) return [];
            if (layout.header && page < layout.header.page) return [];
            if (repeatedChrome.has(line)) return [];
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
    extraPages: MarkedExtraPage[] = [],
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
    const boundaries = refinedBoundaries(columns, body.map(line => ({ y: line.y, items: line.items })));

    function extractPageRows(pageNumber: number, pageBody: ReturnType<typeof markedLines>, pageRotation: number) {
        const prior = Object.entries(previous?.evidence ?? {}).filter(([id, evidence]) => (
            id.startsWith(`p${pageNumber}-`) && !id.includes('-m') && evidence.position
        ));
        const used = new Set<string>();
        return pageBody.map(line => {
            const read = readCells(line, boundaries);
            const date = mapping.date ?? read.cells.findIndex(looksLikeDate);
            const anchor = columnAnchor(read.cellItems[date] ?? []) ?? line.items.find(item => looksLikeDate(item.text)) ?? line.items[0];
            const known = prior.find(([id, evidence]) => !used.has(id) && line.items.some(item => (
                item.position && sameSourceLine(item.position, evidence.position!, pageRotation)
            )));
            const point = anchor.position!;
            const physicalId = `p${pageNumber}-o${point.y}-${point.x}`;
            const candidate = known?.[0] ?? anchor.locator
                ?? (line.wholeLine && pageRotation === 0 ? `p${pageNumber}-r${line.number}` : physicalId);
            const sourceRowId = used.has(candidate) ? physicalId : candidate;
            if (used.has(sourceRowId)) throw new Error('Some lines overlap in the marked area. Select one table at a time or retry the page.');
            used.add(sourceRowId);
            return {
                page: pageNumber, line: line.number, ...read, items: line.items,
                sourceRowId, sourcePosition: known?.[1].position ?? point,
            };
        });
    }

    const headerKeySignature = headerIndex >= 0 ? heading(lineText(lines[headerIndex])) : '';
    const maxPage = Math.max(area.page, ...extraPages.map(entry => entry.page));
    const pages: Line[][] = Array.from({ length: maxPage }, () => []);
    pages[area.page - 1] = body;
    const rows = [...extractPageRows(area.page, body, rotation)];

    for (const extra of extraPages) {
        const extraLines = markedLines(extra.items, area.bounds);
        if (!extraLines.length) continue;
        const extraBody = headerKeySignature
            ? extraLines.filter(line => heading(lineText(line)) !== headerKeySignature)
            : extraLines;
        if (!extraBody.length) continue;
        pages[extra.page - 1] = extraBody;
        rows.push(...extractPageRows(extra.page, extraBody, extra.rotation));
    }

    rows.sort((first, second) => first.page - second.page || first.line - second.line);
    dateOrderFor(mapping, columns, rows);
    return {
        ...details,
        pages,
        ...(extraPages.length ? {} : { markedPage: area.page }),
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
    const transactionDate = columns.findIndex(column => /^(?:(?:transaction|txn|tran|trans|trn|posting|post|booking) (?:date|dt)(?: time)?|txn dt|tran dt|trans dt|post dt|date (?:of )?(?:transaction|txn))$/.test(heading(column.label)));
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

const strongDualMoney = (value: string) => /\d+[.,]\d{2}\b/.test(value)
    || Boolean(parseMoneyParts(value)?.direction)
    || currencyMarkers(value).length > 0;

function sideHeader(lines: Line[]) {
    for (let i = 0; i < lines.length; i++) {
        const match = headersAt(lines, i).find(({ columns }) => isTransactionHeader(columns));
        if (match) return { ...match, start: i };
    }
}

function normalizeDualColumnPage(page: PositionedText[], pageWidth?: number): PositionedText[] {
    if (page.length < 4) return page;
    const lines = groupLines(page);
    const width = pageWidth ?? fallbackWidth(lines);
    const minSplitX = width * 0.36;
    const maxSplitX = width * 0.64;

    const candidates = new Set<number>([width * 0.5]);
    for (const line of lines) {
        if (line.items.length < 4) continue;
        for (let i = 0; i + 1 < line.items.length; i++) {
            const gapLeft = rightEdge(line.items[i]);
            const gapRight = line.items[i + 1].x;
            const center = (gapLeft + gapRight) / 2;
            if (gapRight - gapLeft >= 8 && center >= minSplitX && center <= maxSplitX) {
                candidates.add(Math.round(center * 10) / 10);
            }
        }
    }

    let best: {
        splitX: number;
        score: number;
        bandTop: number;
        bandBottom: number;
    } | undefined;

    for (const splitX of candidates) {
        const leftLines: Line[] = [];
        const rightLines: Line[] = [];
        const anchorYs: number[] = [];
        let dualDataLines = 0;

        for (const line of lines) {
            const crosses = line.items.some(item => item.x < splitX - 1 && rightEdge(item) > splitX + 1);
            if (crosses) continue;
            const left = line.items.filter(item => rightEdge(item) <= splitX + 1);
            const right = line.items.filter(item => item.x >= splitX - 1);
            if (left.length) leftLines.push({ y: line.y, items: left });
            if (right.length) rightLines.push({ y: line.y, items: right });

            const leftData = left.some(item => looksLikeDate(display(item.text))) && left.some(item => strongDualMoney(display(item.text)));
            const rightData = right.some(item => looksLikeDate(display(item.text))) && right.some(item => strongDualMoney(display(item.text)));
            if (leftData && rightData) {
                dualDataLines++;
                anchorYs.push(line.y);
            } else if (leftData || rightData) {
                anchorYs.push(line.y);
            }
        }

        const leftHeader = sideHeader(leftLines);
        const rightHeader = sideHeader(rightLines);
        const dualHeaders = Boolean(leftHeader && rightHeader);
        if (!dualHeaders && dualDataLines < 2) continue;

        if (leftHeader) anchorYs.push(leftLines[leftHeader.start].y, leftLines[leftHeader.bottom].y);
        if (rightHeader) anchorYs.push(rightLines[rightHeader.start].y, rightLines[rightHeader.bottom].y);
        if (!anchorYs.length) continue;

        const bandTop = Math.max(...anchorYs) + 2;
        let bandBottom = Math.min(...anchorYs) - 2;
        for (const line of lines) {
            if (line.y >= bandBottom || line.y < bandBottom - 20) continue;
            const crosses = line.items.some(item => item.x < splitX - 1 && rightEdge(item) > splitX + 1);
            const text = display(lineText(line));
            if (crosses || explicitChromeLine.test(text) || /\b(?:total|balance|page)\b/i.test(text)) break;
            bandBottom = line.y - 2;
        }

        const hasCrossingDataInBand = lines.some(line => line.y <= bandTop && line.y >= bandBottom
            && line.items.some(item => item.x < splitX - 1 && rightEdge(item) > splitX + 1)
            && line.items.some(item => looksLikeDate(display(item.text)) || strongDualMoney(display(item.text))));
        if (hasCrossingDataInBand) continue;

        const score = (dualHeaders ? 50 : 0) + dualDataLines * 10 - Math.abs(splitX - width * 0.5) * 0.01;
        if (!best || score > best.score) best = { splitX, score, bandTop, bandBottom };
    }

    if (!best) return page;
    const { splitX, bandTop, bandBottom } = best;
    const yOffset = (bandTop - bandBottom) + 40;

    const leftBandLines: Line[] = [];
    const rightBandLines: Line[] = [];
    const aboveOrStraddle: PositionedText[] = [];
    const below: PositionedText[] = [];

    for (const line of lines) {
        if (line.y > bandTop) {
            aboveOrStraddle.push(...line.items);
            continue;
        }
        if (line.y < bandBottom) {
            below.push(...line.items);
            continue;
        }
        const crosses = line.items.some(item => item.x < splitX - 1 && rightEdge(item) > splitX + 1);
        if (crosses) {
            aboveOrStraddle.push(...line.items);
            continue;
        }
        const left = line.items.filter(item => rightEdge(item) <= splitX + 1);
        const right = line.items.filter(item => item.x >= splitX - 1);
        if (left.length) leftBandLines.push({ y: line.y, items: left });
        if (right.length) rightBandLines.push({ y: line.y, items: right });
    }

    const leftHeader = sideHeader(leftBandLines);
    const rightHeader = sideHeader(rightBandLines);
    const skipRightHeader = Boolean(
        leftHeader && rightHeader
        && (headerKey(leftHeader.columns) === headerKey(rightHeader.columns)
            || equivalentColumns(leftHeader.columns, rightHeader.columns)),
    );

    const leftItems = leftBandLines.flatMap(line => line.items);
    const keptRightLines = rightBandLines.filter((_line, index) => (
        !(skipRightHeader && rightHeader && index >= rightHeader.start && index <= rightHeader.bottom)
    ));
    const rightItems = keptRightLines.flatMap(line => line.items);
    if (!rightItems.length) return page;

    let shiftX: number;
    if (leftHeader && rightHeader) {
        shiftX = rightHeader.columns[0].x - leftHeader.columns[0].x;
    } else {
        const leftDateXs = leftItems.filter(item => looksLikeDate(display(item.text))).map(item => item.x).sort((a, b) => a - b);
        const rightDateXs = rightItems.filter(item => looksLikeDate(display(item.text))).map(item => item.x).sort((a, b) => a - b);
        shiftX = leftDateXs.length && rightDateXs.length
            ? rightDateXs[Math.floor(rightDateXs.length / 2)] - leftDateXs[Math.floor(leftDateXs.length / 2)]
            : Math.min(...rightItems.map(item => item.x)) - Math.min(...leftItems.map(item => item.x));
    }

    return [
        ...aboveOrStraddle,
        ...leftItems,
        ...rightItems.map(item => ({ ...item, x: item.x - shiftX, y: item.y - yOffset })),
        ...below.map(item => ({ ...item, y: item.y - yOffset })),
    ];
}

export function inspectGenericStatement(pages: PositionedText[][], pageWidths?: number[]): GenericStatementDraft {
    const normalizedPages = pages.map((page, index) => normalizeDualColumnPage(page, pageWidths?.[index]));
    const lines = normalizedPages.map(groupLines);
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
