import Joi from 'joi';

export interface AmountInput {
    amount: number;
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

export const amountFields = {
    amount: Joi.number()
        .positive()
        .max(1_000_000_000)
        .custom((value: number, helpers) => {
            if (Math.round(value * 100) / 100 !== value) return helpers.error('amount.precision');
            return value;
        })
        .required()
        .messages({ 'amount.precision': 'Amount must contain at most two decimal places' }),
    amountType: Joi.string().valid('Debit', 'Credit').required(),
    bankId: objectId.allow(null),
    description: Joi.string().trim().max(500).allow('').default(''),
    amountDate: transactionDate.required(),
};

export const validateAmount = (data: unknown) => Joi.object<AmountInput>(amountFields).required().validate(data);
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
