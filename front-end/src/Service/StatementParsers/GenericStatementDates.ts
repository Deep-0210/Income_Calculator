export type DateOrder = 'day-first' | 'month-first' | 'as-written';

const MONTH_MAP: Record<string, number> = {
    jan: 1, janv: 1, januar: 1, january: 1, janvier: 1, janeiro: 1, januari: 1, ene: 1, enero: 1, gen: 1, gennaio: 1,
    feb: 2, febr: 2, februar: 2, february: 2, fev: 2, fevr: 2, fevrier: 2, febbraio: 2, febrero: 2, fevereiro: 2, februari: 2,
    mar: 3, marz: 3, maerz: 3, march: 3, mars: 3, marzo: 3, marco: 3, mrt: 3, maart: 3, mrz: 3,
    apr: 4, april: 4, aprill: 4, avr: 4, avril: 4, abr: 4, abril: 4, aprile: 4,
    may: 5, mai: 5, mag: 5, maggio: 5, mayo: 5, maio: 5, mei: 5,
    jun: 6, june: 6, juni: 6, juin: 6, giu: 6, giugno: 6, junio: 6, junho: 6,
    jul: 7, july: 7, juli: 7, juil: 7, juillet: 7, lug: 7, luglio: 7, julio: 7, julho: 7,
    aug: 8, august: 8, aout: 8, ago: 8, agosto: 8, augustus: 8,
    sep: 9, sept: 9, september: 9, septembre: 9, septiembre: 9, set: 9, settembre: 9, setembro: 9,
    oct: 10, october: 10, octobre: 10, octubre: 10, okt: 10, oktober: 10, ott: 10, ottobre: 10, out: 10, outubro: 10,
    nov: 11, november: 11, novembre: 11, noviembre: 11, novembro: 11,
    dec: 12, december: 12, decembre: 12, dez: 12, dezember: 12, dic: 12, diciembre: 12, dicembre: 12, dezembro: 12,
};

function monthNumber(raw: string): number {
    const key = raw.toLowerCase().replace(/\.+$/, '');
    return MONTH_MAP[key] ?? MONTH_MAP[key.slice(0, 4)] ?? MONTH_MAP[key.slice(0, 3)] ?? 0;
}

const suffix = /(?:\s+|T)\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:\s*(?:Z|[+-]\d{2}:?\d{2}|[AP]M))?$/i;
const numericDate = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/;
const yearFirst = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/;
const cjkDate = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;
const dayName = /^(\d{1,2})\.?[ ./-]+([a-z]{3,11})\.?[ ./-]+(\d{2}|\d{4})$/i;
const monthName = /^([a-z]{3,11})\.?[ ./-]+(\d{1,2})(?:,)?[ ./-]+(\d{2}|\d{4})$/i;
const printedDate = [yearFirst, cjkDate, numericDate, dayName, monthName].map(pattern => pattern.source.slice(1, -1)).join('|');
const periodLine = new RegExp(
    String.raw`\b(?:statement\s+period|period|statement\s+from)\s*[:=-]?\s*(?<from>${printedDate})\s*(?:[-–—]|\bto\b)\s*(?<to>${printedDate})\b`,
    'i',
);

const dateOnly = (value: string) => value.trim().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(suffix, '');

export function looksLikeDate(value: string) {
    const text = dateOnly(value);
    if (numericDate.test(text) || yearFirst.test(text) || cjkDate.test(text)) return true;
    const namedDay = dayName.exec(text);
    if (namedDay) return monthNumber(namedDay[2]) > 0;
    const namedMonth = monthName.exec(text);
    return Boolean(namedMonth && monthNumber(namedMonth[1]) > 0);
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
    const iso = yearFirst.exec(text) ?? cjkDate.exec(text);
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
        month = monthNumber(match[namedDay ? 2 : 1]);
        day = Number(match[namedDay ? 1 : 2]);
    } else return '';
    if (year.length === 2) year = `20${year}`;
    const valueIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const parsed = new Date(`${valueIso}T00:00:00Z`);
    return Number(year) >= 1900 && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === valueIso ? valueIso : '';
}

export function statementPeriod(lines: string[]): { statementFrom?: string; statementTo?: string } {
    for (const rawLine of lines) {
        const line = rawLine.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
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
