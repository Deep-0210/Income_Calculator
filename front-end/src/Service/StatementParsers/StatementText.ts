import { PositionedText } from '../../Components/Types/StatementImport';
import { CurrencyCode, currencyExponent, DEFAULT_CURRENCY } from '../../Utils/currency';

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

const currencyCodes = 'INR|USD|EUR|GBP|AED|CAD|AUD|SGD|CHF|JPY|KWD|NZD|CNY|HKD|SAR|QAR|ZAR|BHD|OMR';
const currencyToken = `${currencyCodes}|Rs\\.?|₹|US\\$|CA\\$|AU?\\$|S\\$|[$€£¥]`;
const headerMarker = new RegExp(`\\b(?:${currencyCodes})\\b|(?:US|CA|AU?|S)\\$|\\bRs\\.(?=\\s|\\d)|[₹$€£¥]`, 'gi');
const amountParts = new RegExp(`^([+-])?\\s*(${currencyToken})?\\s*([+-])?\\s*([\\d.,'’ ]+)\\s*(${currencyToken})?\\s*(?:\\(?\\s*(DR|CR)\\s*\\)?)?$`, 'i');
const currencySymbols: Record<string, string> = {
    'RS': 'INR', 'RS.': 'INR', '₹': 'INR', '€': 'EUR', '£': 'GBP',
    'US$': 'USD', 'CA$': 'CAD', 'A$': 'AUD', 'AU$': 'AUD', 'S$': 'SGD',
};

export function currencyMarkers(text: string) {
    return Array.from(text.matchAll(headerMarker), match => normalizeCurrencyMarker(match[0]));
}

function normalizeCurrencyMarker(marker: string) {
    const key = marker.toUpperCase();
    return currencySymbols[key] ?? key;
}

export function currencyMarkerMatches(marker: string, currency: CurrencyCode) {
    if (marker === '$') return ['USD', 'CAD', 'AUD', 'SGD'].includes(currency);
    if (marker === '¥') return currency === 'JPY';
    return marker === currency;
}

export function parseMoneyParts(value: string) {
    const text = display(value.normalize('NFKC').replace(/[−–]/g, '-'));
    const negative = text.startsWith('(') && text.endsWith(')');
    const match = amountParts.exec(negative ? text.slice(1, -1).trim() : text);
    if (!match) return;
    const [, outerSign, prefix, innerSign, number, suffix, indicator] = match;
    if ((outerSign && innerSign) || (negative && (outerSign || innerSign))) return;
    const sign = outerSign ?? innerSign;
    const signedDirection = negative || sign === '-' ? 'Debit' : sign === '+' ? 'Credit' : undefined;
    const markedDirection = indicator?.toUpperCase() === 'DR' ? 'Debit' : indicator ? 'Credit' : undefined;
    if (signedDirection && markedDirection && signedDirection !== markedDirection) return;
    return {
        number: number.trim(),
        direction: markedDirection ?? signedDirection,
        markedDirection,
        currencies: [prefix, suffix].filter(Boolean).map(normalizeCurrencyMarker),
    } as const;
}

export function money(
    value: string,
    kind: 'Debit' | 'Credit' | 'balance',
    currency: CurrencyCode = DEFAULT_CURRENCY,
): number | undefined {
    const parts = parseMoneyParts(value);
    if (!parts || parts.currencies.some(marker => !currencyMarkerMatches(marker, currency))) return;
    const { direction, markedDirection } = parts;
    if ((kind === 'Debit' && markedDirection === 'Credit') || (kind === 'Credit' && direction === 'Debit')) return;

    const grouped = /^(\d{1,3})([ '’])\d{3}(?:\2\d{3})*(?:[.,]\d+)?$/.test(parts.number);
    const stripped = grouped ? parts.number.replace(/[ '’]/gu, '') : parts.number;

    // Support European format (`1.234,56` with dot grouping, or `12,50` with 1-2 decimal digits)
    // while keeping standard comma-thousands numbers (`12,500`, `1,234.56`) unambiguous.
    const euroMatch = /^(\d{1,3}(?:\.\d{3})+),(\d+)$/.exec(stripped)
        ?? /^(\d+),(\d{1,2})$/.exec(stripped);
    const stdMatch = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d+))?$/.exec(stripped);
    const match = euroMatch ?? stdMatch;
    if (!match) return;

    const [, rawInteger, fraction = ''] = match;
    const exponent = currencyExponent(currency);
    if (fraction.length > exponent) return;

    const integer = euroMatch ? rawInteger.replace(/\./g, '') : rawInteger.replace(/,/g, '');
    const amount = Number(integer) * (10 ** exponent) + Number(fraction.padEnd(exponent, '0'));
    if (!Number.isSafeInteger(amount)) return;
    return kind === 'balance' && direction === 'Debit' ? -amount : amount;
}

function currencyOf(lines: string[]): string | null {
    const currencies = lines.flatMap(line => Array.from(line.matchAll(/\b(?:account\s+)?currency\s*[:=-]?\s*([A-Z]{3})\b/gi),
        match => match[1].toUpperCase()));
    const explicit = currencies.find(Boolean);
    if (explicit) return explicit;
    const context = lines.filter(line => /\b(?:statement|balance|amount|debit|credit|withdrawal|deposit|total\s+(?:withdrawals?|deposits?))\b/i.test(line)).join(' ');
    // These symbols need the selected account or an explicit currency code to disambiguate them.
    return currencyMarkers(context).find(marker => marker !== '$' && marker !== '¥') ?? null;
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
