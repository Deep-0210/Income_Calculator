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

const currencyPrefixPattern = /^(?:(?:INR|Rs\.?|₹|US\$|CA\$|A\$|S\$|[$€£¥]|USD|EUR|GBP|AED|SGD|AUD|CAD|CHF|JPY|KWD)\s*)+/i;
const currencySuffixPattern = /\s*(?:INR|USD|EUR|GBP|AED|SGD|AUD|CAD|CHF|JPY|KWD|[€£¥$])$/i;

export function money(
    value: string,
    kind: 'Debit' | 'Credit' | 'balance',
    currency: CurrencyCode = DEFAULT_CURRENCY,
): number | undefined {
    const stripped = value
        .replace(currencyPrefixPattern, '')
        .replace(currencySuffixPattern, '')
        .replace(/\s+/g, '')
        .replace(/\((DR|CR)\)$/i, '$1');

    // Support European format (`1.234,56` with dot grouping, or `12,50` with 1-2 decimal digits)
    // while keeping standard comma-thousands numbers (`12,500`, `1,234.56`) unambiguous.
    const euroMatch = /^([+-]?)(\d{1,3}(?:\.\d{3})+),(\d+)(DR|CR)?$/i.exec(stripped)
        ?? /^([+-]?)(\d+),(\d{1,2})(DR|CR)?$/i.exec(stripped);
    const stdMatch = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d+))?(DR|CR)?$/i.exec(stripped);
    const match = euroMatch ?? stdMatch;
    if (!match) return;

    const [, sign, rawInteger, fraction = '', direction] = match;
    const exponent = currencyExponent(currency);
    if (fraction.length > exponent) return;

    const integer = euroMatch ? rawInteger.replace(/\./g, '') : rawInteger.replace(/,/g, '');
    const marker = direction?.toUpperCase();
    if ((kind === 'Debit' && marker === 'CR') || (kind === 'Credit' && (marker === 'DR' || sign === '-'))) return;
    const amount = Number(integer) * (10 ** exponent) + Number(fraction.padEnd(exponent, '0'));
    if (!Number.isSafeInteger(amount)) return;
    return kind === 'balance' && (marker === 'DR' || sign === '-') ? -amount : amount;
}

function currencyOf(lines: string[]): string | null {
    const currencies = lines.flatMap(line => Array.from(line.matchAll(/\b(?:account\s+)?currency\s*[:=-]?\s*([A-Z]{3})\b/gi),
        match => match[1].toUpperCase()));
    const explicit = currencies.find(Boolean);
    if (explicit) return explicit;
    const context = lines.filter(line => /\b(?:statement|balance|amount|debit|credit|withdrawal|deposit|total\s+(?:withdrawals?|deposits?))\b/i.test(line)).join(' ');
    const codeMatch = /\b(USD|EUR|GBP|AUD|CAD|JPY|AED|SGD|CHF|KWD|INR|CNY|HKD|NZD|SAR|QAR|ZAR|BHD|OMR)\b/.exec(context);
    if (codeMatch) return codeMatch[1];
    if (/\bCA\$/i.test(context)) return 'CAD';
    if (/\bA\$/i.test(context)) return 'AUD';
    if (/\bS\$/i.test(context)) return 'SGD';
    if (/€/.test(context)) return 'EUR';
    if (/£/.test(context)) return 'GBP';
    if (/¥/.test(context)) return 'JPY';
    if (/\$/.test(context)) return 'USD';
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
