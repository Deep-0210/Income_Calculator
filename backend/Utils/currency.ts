export const CURRENCY_ALLOWLIST_VERSION = '1' as const;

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

const MAX_MAJOR_AMOUNT = 1_000_000_000;
const BASE10_POSITIVE_INT = /^[1-9]\d{0,15}$/;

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
    return minor >= 1 && minor / factor === amount && amount <= MAX_MAJOR_AMOUNT;
}

export function toMinorUnits(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY): number {
    const factor = 10 ** currencyExponent(currency);
    return Math.round(amount * factor);
}

export function toMinorUnitString(amount: number, currency: CurrencyCode = DEFAULT_CURRENCY): string {
    return String(toMinorUnits(amount, currency));
}

export function fromMinorUnits(minor: number | string | bigint, currency: CurrencyCode = DEFAULT_CURRENCY): number {
    const factor = 10 ** currencyExponent(currency);
    return Number(minor) / factor;
}

export function exactMinorUnits(amount: number, amountMinor: string | null | undefined, currency: CurrencyCode): bigint {
    return BigInt(amountMinor || toMinorUnitString(amount, currency));
}

export function sumMinorUnits(
    rows: readonly { amount: number; amountMinor?: string; amountType: 'Credit' | 'Debit' }[],
    currency: CurrencyCode,
) {
    let credit = 0n;
    let debit = 0n;
    for (const row of rows) {
        const minor = exactMinorUnits(row.amount, row.amountMinor, currency);
        if (row.amountType === 'Credit') credit += minor;
        else debit += minor;
    }
    return { credit, debit, net: credit - debit };
}

export function parseMinorUnitString(value: unknown, currency: CurrencyCode): {
    minor?: number;
    amount?: number;
    amountMinor?: string;
    error?: string;
} {
    if (typeof value !== 'string' || !BASE10_POSITIVE_INT.test(value)) {
        return { error: 'Minor-unit amount must be a positive base-10 integer string.' };
    }
    const minor = Number(value);
    const factor = 10 ** currencyExponent(currency);
    const maxMinor = MAX_MAJOR_AMOUNT * factor;
    if (!Number.isSafeInteger(minor) || minor < 1 || minor > maxMinor) {
        return { error: 'Amount is outside the allowed currency bounds.' };
    }
    return { minor, amount: minor / factor, amountMinor: value };
}

export function resolveMajorAndMinorAmount(input: {
    amount?: number;
    amountMinor?: string;
    currency: CurrencyCode;
}): { amount?: number; amountMinor?: string; minor?: number; error?: string } {
    const { amount, amountMinor, currency } = input;
    if (amountMinor !== undefined) {
        const parsed = parseMinorUnitString(amountMinor, currency);
        if (parsed.error || parsed.minor === undefined || parsed.amount === undefined) {
            return { error: parsed.error };
        }
        if (amount !== undefined && (!hasValidCurrencyPrecision(amount, currency) || toMinorUnits(amount, currency) !== parsed.minor)) {
            return { error: 'Amount and minor-unit amount do not match.' };
        }
        return { amount: parsed.amount, amountMinor: parsed.amountMinor, minor: parsed.minor };
    }

    if (amount === undefined || !hasValidCurrencyPrecision(amount, currency)) {
        const decimals = currencyExponent(currency);
        return {
            error: decimals === 0
                ? `${currency} amounts must be whole numbers with no fractional digits.`
                : `${currency} amounts must contain at most ${decimals} decimal places.`,
        };
    }

    const minor = toMinorUnits(amount, currency);
    return { amount: minor / 10 ** currencyExponent(currency), amountMinor: String(minor), minor };
}
