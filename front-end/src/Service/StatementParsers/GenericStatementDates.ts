export type DateOrder = 'day-first' | 'month-first' | 'as-written';

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const suffix = /(?:\s+|T)\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?$/i;
const numericDate = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/;
const yearFirst = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/;
const dayName = /^(\d{1,2})[ ./-]+([a-z]{3,9})[ ./-]+(\d{2}|\d{4})$/i;
const monthName = /^([a-z]{3,9})[ ./-]+(\d{1,2})(?:,)?[ ./-]+(\d{2}|\d{4})$/i;
const printedDate = [yearFirst, numericDate, dayName, monthName].map(pattern => pattern.source.slice(1, -1)).join('|');
const periodLine = new RegExp(
    String.raw`\b(?:statement\s+period|period|statement\s+from)\s*[:=-]?\s*(?<from>${printedDate})\s*(?:[-–—]|\bto\b)\s*(?<to>${printedDate})\b`,
    'i',
);

const dateOnly = (value: string) => value.trim().replace(suffix, '');

export function looksLikeDate(value: string) {
    const text = dateOnly(value);
    return [numericDate, yearFirst, dayName, monthName].some(pattern => pattern.test(text));
}

export function dateOrderEvidence(value: string): DateOrder | 'ambiguous' | undefined {
    const match = numericDate.exec(dateOnly(value));
    if (!match) return;
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (first > 12 && second <= 12) return 'day-first';
    if (second > 12 && first <= 12) return 'month-first';
    if (first !== second && first <= 12 && second <= 12) return 'ambiguous';
}

export function parseDate(value: string, order: DateOrder) {
    const text = dateOnly(value);
    const iso = yearFirst.exec(text);
    const numeric = numericDate.exec(text);
    const namedDay = dayName.exec(text);
    const namedMonth = monthName.exec(text);
    let year: string;
    let month: number;
    let day: number;
    if (iso) {
        year = iso[1];
        month = Number(iso[2]);
        day = Number(iso[3]);
    } else if (numeric) {
        if (order === 'as-written' && Number(numeric[1]) !== Number(numeric[2])) return '';
        year = numeric[3];
        month = Number(numeric[order === 'day-first' ? 2 : 1]);
        day = Number(numeric[order === 'day-first' ? 1 : 2]);
    } else if (namedDay || namedMonth) {
        const match = namedDay ?? namedMonth!;
        year = match[3];
        month = months.indexOf(match[namedDay ? 2 : 1].slice(0, 3).toLowerCase()) + 1;
        day = Number(match[namedDay ? 1 : 2]);
    } else return '';
    if (year.length === 2) year = `20${year}`;
    const valueIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const parsed = new Date(`${valueIso}T00:00:00Z`);
    return Number(year) >= 1900 && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === valueIso ? valueIso : '';
}

export function statementPeriod(lines: string[]): { statementFrom?: string; statementTo?: string } {
    for (const line of lines) {
        const groups = periodLine.exec(line)?.groups;
        if (!groups) continue;
        const firstOrder = dateOrderEvidence(groups.from);
        const lastOrder = dateOrderEvidence(groups.to);
        const dayFirst = firstOrder === 'day-first' || lastOrder === 'day-first';
        const monthFirst = firstOrder === 'month-first' || lastOrder === 'month-first';
        if (dayFirst && monthFirst) continue;
        const order = dayFirst ? 'day-first' : monthFirst ? 'month-first' : 'as-written';
        const statementFrom = parseDate(groups.from, order);
        const statementTo = parseDate(groups.to, order);
        if (statementFrom && statementTo && statementFrom <= statementTo) return { statementFrom, statementTo };
    }
    return {};
}
