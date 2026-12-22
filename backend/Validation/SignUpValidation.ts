import Joi from 'joi';

interface Credentials { email: string; password: string }
interface Registration extends Credentials { name: string }
interface OtpInput { email: string; otp: string; registrationToken: string }

const email = Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required();
const name = Joi.string().trim().max(100).pattern(/^[^\x00-\x1f\x7f]+$/).required().messages({ 'string.pattern.base': 'Enter a valid name' });
const newPassword = Joi.string().required().custom((value: string, helpers) => {
    if (Array.from(value).length < 15) return helpers.error('password.length');
    if (Buffer.byteLength(value, 'utf8') > 72) return helpers.error('password.bytes');
    return value;
}).messages({ 'password.bytes': 'Password must be at most 72 UTF-8 bytes', 'password.length': 'Password must contain at least 15 characters' });

export const validateSignUpUser = (data: unknown) => Joi.object<Registration>({
    name,
    email,
    password: newPassword,
}).required().validate(data);

export const validateLogin = (data: unknown) => Joi.object<Credentials>({ email, password: Joi.string().max(1024).required() }).required().validate(data);
export const validateProfile = (data: unknown) => Joi.object<{ name: string }>({ name }).required().validate(data);

export const validateOtp = (data: unknown) => Joi.object<OtpInput>({
    email,
    registrationToken: Joi.string().hex().length(64).required(),
    otp: Joi.string().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'Enter a six-digit registration code' }),
}).required().validate(data);
