import Joi from 'joi';
import { CurrencyCode, DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '../Utils/currency';

export const bankNameSchema = Joi.string().trim().max(100).pattern(/^[^\x00-\x1f\x7f]+$/).required();
export const bankCurrencySchema = Joi.string().valid(...SUPPORTED_CURRENCIES).default(DEFAULT_CURRENCY);

export const validateBank = (data: unknown) => Joi.object<{ name: string; currency: CurrencyCode }>({
    name: bankNameSchema,
    currency: bankCurrencySchema,
}).required().validate(data);
