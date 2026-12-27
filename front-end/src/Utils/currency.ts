export const CURRENCY_EXPONENTS = {
    INR: 2,
    USD: 2,
    EUR: 2,
    GBP: 2,
    AED: 2,
    SGD: 2,
    AUD: 2,
    CAD: 2,
    CHF: 2,
    JPY: 0,
    KWD: 3,
} as const;

export type CurrencyCode = keyof typeof CURRENCY_EXPONENTS;
export const SUPPORTED_CURRENCIES = Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[];
export const DEFAULT_CURRENCY: CurrencyCode = 'INR';

const NUMBER_FORMATTERS = new Map<CurrencyCode, Intl.NumberFormat>();

export function isSupportedCurrency(value: unknown): value is CurrencyCode {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENTS, value);
}

export function normalizeCurrency(value: unknown): CurrencyCode {
    return isSupportedCurrency(value) ? value : DEFAULT_CURRENCY;
}

export function currencyExponent(currency: CurrencyCode): number {
    return CURRENCY_EXPONENTS[currency];
}

export function hasValidCurrencyPrecision(amount: number, currency: CurrencyCode): boolean {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const factor = 10 ** currencyExponent(currency);
    const minor = Math.round(amount * factor);
    return minor >= 1 && minor / factor === amount && amount <= 1_000_000_000;
}

export function amountPatternForCurrency(currency: CurrencyCode): RegExp {
    const exp = currencyExponent(currency);
    if (exp === 0) return /^\d+$/;
    return new RegExp(`^(?:\\d+(?:\\.\\d{0,${exp}})?|\\.\\d{1,${exp}})$`);
}

export function toMinorUnits(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY): number {
    const factor = 10 ** currencyExponent(currency);
    return Math.round(amount * factor);
}

export function toMinorUnitString(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY): string {
    return String(toMinorUnits(amount, currency));
}

export function fromMinorUnits(minor: number | string, currency: CurrencyCode = DEFAULT_CURRENCY): number {
    const factor = 10 ** currencyExponent(currency);
    return Number(minor) / factor;
}

function currencyFormatter(currency: CurrencyCode): Intl.NumberFormat {
    let formatter = NUMBER_FORMATTERS.get(currency);
    if (!formatter) {
        const exp = currencyExponent(currency);
        const locale = currency === 'INR' ? 'en-IN' : 'en-US';
        formatter = new Intl.NumberFormat(locale, {
            style: 'currency',
            currency,
            minimumFractionDigits: exp,
            maximumFractionDigits: exp,
        });
        NUMBER_FORMATTERS.set(currency, formatter);
    }
    return formatter;
}

export function formatMoney(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY, includeCode = true): string {
    const base = currencyFormatter(currency).format(amount);
    return includeCode ? `${base} ${currency}` : base;
}

export function formatSignedMoney(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY, includeCode = true): string {
    if (amount > 0) return `+${formatMoney(amount, currency, includeCode)}`;
    if (amount < 0) return `−${formatMoney(Math.abs(amount), currency, includeCode)}`;
    return formatMoney(0, currency, includeCode);
}
