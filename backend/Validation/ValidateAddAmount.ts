import Joi from 'joi';
import {
    CurrencyCode,
    currencyExponent,
    SUPPORTED_CURRENCIES,
    parseMinorUnitString,
} from '../Utils/currency';

export interface AmountInput {
    amount?: number;
    amountMinor?: string;
    currency?: CurrencyCode;
    amountType: 'Debit' | 'Credit';
    bankId?: string | null;
    description: string;
    amountDate: string;
}

interface TransactionQuery {
    page: number;
    limit: number;
    month?: number;
    year?: number;
    from?: string;
    to?: string;
    period?: 'all';
    bankId?: string;
    currency?: CurrencyCode;
    amountType?: 'Debit' | 'Credit';
    search?: string;
}

export const transactionDate = Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .custom((value: string, helpers) => {
        const parsed = new Date(`${value}T00:00:00.000Z`);
        const isRealCalendarDate = Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        if (!isRealCalendarDate || Number(value.slice(0, 4)) < 1900) {
            return helpers.error('date.invalid');
        }
        return value;
    })
    .messages({ 'date.invalid': 'Enter a valid calendar date' });

export const objectId = Joi.string().hex().length(24);
export const currencySchema = Joi.string().valid(...SUPPORTED_CURRENCIES);
export const minorAmountSchema = Joi.string().pattern(/^[1-9]\d{0,15}$/);

export const amountFields = {
    amount: Joi.number()
        .positive()
        .max(1_000_000_000)
        .custom((value: number, helpers) => {
            const parent = helpers.state.ancestors?.[0] as { currency?: CurrencyCode; bankId?: string | null } | undefined;
            const maxFactor = parent?.currency
                ? 10 ** currencyExponent(parent.currency)
                : parent?.bankId || (parent?.bankId === undefined && helpers.prefs.context?.useExistingCurrency === true)
                    ? 1000
                    : 100;
            if (Math.round(value * maxFactor) / maxFactor !== value) return helpers.error('amount.precision');
            return value;
        })
        .messages({ 'amount.precision': 'Amount exceeds supported decimal precision for this currency' }),
    amountMinor: minorAmountSchema,
    currency: currencySchema,
    amountType: Joi.string().valid('Debit', 'Credit').required(),
    bankId: objectId.allow(null),
    description: Joi.string().trim().max(500).allow('').default(''),
    amountDate: transactionDate.required(),
};

const amountSchema = Joi.object<AmountInput>(amountFields)
    .or('amount', 'amountMinor')
    .custom((value: AmountInput, helpers) => {
        if (value.amountMinor !== undefined && value.currency !== undefined) {
            const parsed = parseMinorUnitString(value.amountMinor, value.currency);
            if (parsed.error) return helpers.message({ custom: parsed.error });
            if (value.amount !== undefined && Math.round(value.amount * 10 ** currencyExponent(value.currency)) !== parsed.minor) {
                return helpers.message({ custom: 'Amount and minor-unit amount do not match.' });
            }
        }
        return value;
    })
    .required();

export const validateAmount = (data: unknown) => amountSchema.validate(data);
export const validateAmountUpdate = (data: unknown) => amountSchema.validate(data, { context: { useExistingCurrency: true } });

export const validateAmountId = (data: unknown) => objectId.required().validate(data);

// Clients filter by either (month + year), (from + to), or period='all'.
export const validatePagination = (data: unknown) => Joi.object<TransactionQuery>({
    page: Joi.number().integer().min(1).max(1_000_000).required(),
    limit: Joi.number().integer().min(1).max(100).required(),
    month: Joi.number().integer().min(1).max(12),
    year: Joi.number().integer().min(1900).max(9999),
    from: transactionDate,
    to: transactionDate,
    period: Joi.string().valid('all'),
    bankId: Joi.alternatives().try(objectId, Joi.string().valid('none')),
    currency: currencySchema,
    amountType: Joi.string().valid('Debit', 'Credit'),
    search: Joi.string().trim().max(100).allow(''),
})
    .and('month', 'year')
    .and('from', 'to')
    .xor('month', 'from', 'period')
    .custom((value: TransactionQuery, helpers) => {
        if (value.from && value.to && value.from > value.to) return helpers.error('date.range');
        return value;
    })
    .messages({ 'date.range': 'Start date must be on or before the end date' })
    .required()
    .validate(data);
