import Joi from 'joi';

export interface AmountInput {
    amount: number;
    amountType: 'Debit' | 'Credit';
    description: string;
    amountDate: string;
}

interface Pagination { pageNo: number; rowPerPage: number; month: number; year: number }

const date = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value: string, helpers) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value || Number(value.slice(0, 4)) < 1900) {
        return helpers.error('date.invalid');
    }
    return value;
}).required().messages({ 'date.invalid': 'Amount date must be a valid calendar date' });

const amountFields = {
    amount: Joi.number().positive().max(1_000_000_000).custom((value: number, helpers) => {
        if (Math.round(value * 100) / 100 !== value) return helpers.error('amount.precision');
        return value;
    }).required().messages({ 'amount.precision': 'Amount must contain at most two decimal places' }),
    amountType: Joi.string().valid('Debit', 'Credit').required(),
    description: Joi.string().trim().max(500).allow('').default(''),
    amountDate: date,
};
const id = Joi.string().hex().length(24).required();

export const validateAddAmount = (data: unknown) => Joi.object<AmountInput>(amountFields).required().validate(data);
export const validateUpdateAmount = (data: unknown) => Joi.object<AmountInput & { id: string }>({ ...amountFields, id }).required().validate(data);
export const validateAmountId = (data: unknown) => id.validate(data);

export const validatePagination = (data: unknown) => Joi.object<Pagination>({
    pageNo: Joi.number().integer().min(1).max(1_000_000).required(),
    rowPerPage: Joi.number().integer().min(1).max(100).required(),
    month: Joi.number().integer().min(1).max(12).required(),
    year: Joi.number().integer().min(1900).max(9999).required(),
}).required().validate(data);
