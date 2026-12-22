import Joi from 'joi';

export const bankNameSchema = Joi.string().trim().max(100).pattern(/^[^\x00-\x1f\x7f]+$/).required();

export const validateBank = (data: unknown) => Joi.object<{ name: string }>({ name: bankNameSchema }).required().validate(data);
