import { PositionedText } from '../../Components/Types/StatementImport';

export type Line = { y: number; items: PositionedText[] };
export const datePattern = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/;

export function groupLines(page: PositionedText[]): Line[] {
    const lines: Line[] = [];
    for (const item of [...page].sort((a, b) => b.y - a.y || a.x - b.x)) {
        if (!item.text.trim()) continue;
        const line = lines[lines.length - 1];
        if (line && Math.abs(line.y - item.y) <= 2) line.items.push(item);
        else lines.push({ y: item.y, items: [item] });
    }
    for (const line of lines) line.items.sort((a, b) => a.x - b.x);
    return lines;
}

export function display(value: string) {
    return value.replace(/\s+/gu, ' ').trim();
}

export const lineText = (line: Line) => display(line.items.map(item => item.text).join(' '));

export function isoDate(value: string) {
    const match = datePattern.exec(value);
    if (!match) return '';
    const [, day, month, year] = match;
    const fullYear = year.length === 2 ? `20${year}` : year;
    const iso = `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return Number(fullYear) >= 1900 && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : '';
}

export function money(value: string, kind: 'Debit' | 'Credit' | 'balance'): number | undefined {
    const input = value.replace(/^(?:INR|Rs\.?|₹)\s*/i, '').replace(/\s+/g, '').replace(/\((DR|CR)\)$/i, '$1');
    const match = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?(DR|CR)?$/i.exec(input);
    if (!match) return;
    const [, sign, integer, fraction = '', direction] = match;
    const marker = direction?.toUpperCase();
    if ((kind === 'Debit' && marker === 'CR') || (kind === 'Credit' && (marker === 'DR' || sign === '-'))) return;
    const amount = Number(integer.replace(/,/g, '')) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(amount)) return;
    return kind === 'balance' && (marker === 'DR' || sign === '-') ? -amount : amount;
}

function currencyOf(lines: string[]): string | null {
    const explicit = lines.map(line => /\b(?:account\s+)?currency\s*[:=-]?\s*([A-Z]{3})\b/i.exec(line)?.[1].toUpperCase()).find(Boolean);
    if (explicit) return explicit;
    const context = lines.filter(line => /\b(?:statement|balance|total\s+(?:withdrawals?|deposits?))\b/i.test(line)).join(' ');
    const other = /\b(USD|EUR|GBP|AUD|CAD|JPY|AED|SGD|CHF|CNY|HKD|NZD)\b/.exec(context);
    if (other) return other[1];
    if (/[$€£¥]/u.test(context)) return 'foreign';
    return /\bINR\b|₹|\bRs\.(?=\s|\d)/i.test(context) ? 'INR' : null;
}

export function statementMetadata(lines: string[]) {
    const accountNumbers = [...new Set(lines.flatMap(line => {
        const match = /\b(?:account|a\/c)\s*(?:no\.?|number|ending(?:\s+in)?)?\s*[:=#-]?\s*((?:[xX*•-]+\s*)?(?:\d[ -]?){3,19}\d)\b/i.exec(line);
        return match ? [match[1].trim()] : [];
    }))];
    const fullNumbers = accountNumbers.map(number => number.replace(/\D/g, '')).filter(number => number.length > 4);
    const accountPatterns = fullNumbers.map(number => ({
        pattern: new RegExp(number.split('').join('[\\s-]*'), 'g'), masked: `•••• ${number.slice(-4)}`,
    }));
    const redact = (text: string) => accountPatterns.reduce((value, account) => value.replace(account.pattern, account.masked), text);
    let period: { statementFrom?: string; statementTo?: string } = {};
    const range = lines.map(line => /\b(?:statement\s+period|period|statement\s+from)\s*[:=-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s*(?:-|–|to)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/i.exec(line)).find(Boolean);
    if (range) {
        const from = isoDate(range[1]);
        const to = isoDate(range[2]);
        if (from && to && from <= to) period = { statementFrom: from, statementTo: to };
    }

    return {
        redact,
        metadata: { ...period, detectedCurrency: currencyOf(lines), maskedAccountHint: accountNumbers[0]?.slice(-4) },
    };
}
