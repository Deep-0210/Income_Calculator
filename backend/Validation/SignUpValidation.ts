import Joi from 'joi';

interface Credentials {
    email: string;
    password: string;
}

interface Registration extends Credentials {
    name: string;
}

interface OtpInput {
    email: string;
    otp: string;
    registrationToken: string;
}

interface RegistrationResend {
    email: string;
    registrationToken: string;
}

interface EmailChangeInput {
    name: string;
    email: string;
    confirmEmail: string;
    password: string;
}

interface EmailChangeVerification {
    changeToken: string;
    currentCode: string;
    newCode: string;
}

const email = Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(254).required();
const name = Joi.string()
    .trim()
    .max(100)
    .pattern(/^[^\x00-\x1f\x7f]+$/)
    .required()
    .messages({ 'string.pattern.base': 'Enter a valid name' });

const newPassword = Joi.string()
    .required()
    .custom((value: string, helpers) => {
        if (Array.from(value).length < 8) return helpers.error('password.length');
        // bcrypt truncates inputs beyond 72 UTF-8 bytes.
        if (Buffer.byteLength(value, 'utf8') > 72) return helpers.error('password.bytes');
        if (!/\p{Lu}/u.test(value)) return helpers.error('password.uppercase');
        if (!/\p{Ll}/u.test(value)) return helpers.error('password.lowercase');
        if (!/\p{Nd}/u.test(value)) return helpers.error('password.number');
        if (!/[\p{P}\p{S}]/u.test(value)) return helpers.error('password.special');
        return value;
    })
    .messages({
        'password.bytes': 'Password must be at most 72 UTF-8 bytes',
        'password.length': 'Password must contain at least 8 characters',
        'password.uppercase': 'Password must contain an uppercase letter',
        'password.lowercase': 'Password must contain a lowercase letter',
        'password.number': 'Password must contain a number',
        'password.special': 'Password must contain a special character',
    });

function containsPersonalInfo(password: string, userName: string, userEmail: string): boolean {
    const stripAccentsAndLower = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
    const compactPassword = stripAccentsAndLower(password).replace(/[^\p{L}\p{N}]/gu, '');

    return [userName, userEmail.split('@')[0]].some(value => {
        const normalized = stripAccentsAndLower(value);
        const parts = [normalized.replace(/[^\p{L}\p{N}]/gu, ''), ...normalized.split(/[^\p{L}]+/u)];
        // Ignore short fragments (< 3 chars) that commonly appear by chance in unrelated passwords.
        return parts.some(part => Array.from(part).length >= 3 && compactPassword.includes(part));
    });
}

const PERSONAL_PASSWORD_MSG = 'Password must not contain your name or email username';

export function passwordUsesPersonalInfo(password: string, userName: string, userEmail: string): string | undefined {
    if (containsPersonalInfo(password, userName, userEmail)) return PERSONAL_PASSWORD_MSG;
}

export const validateSignUpUser = (data: unknown) => Joi.object<Registration>({
    name,
    email,
    password: newPassword,
})
    .required()
    .custom((value: Registration, helpers) => {
        if (containsPersonalInfo(value.password, value.name, value.email)) {
            return helpers.error('password.personal');
        }
        return value;
    })
    .messages({ 'password.personal': PERSONAL_PASSWORD_MSG })
    .validate(data);

export const validatePasswordResetRequest = (data: unknown) => Joi.object<{ email: string }>({ email }).required().validate(data);

export const validatePasswordReset = (data: unknown) => Joi.object<Credentials & { resetToken: string; otp: string }>({
    email,
    resetToken: Joi.string().hex().length(64).required(),
    otp: Joi.string().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'Enter the six-digit reset code' }),
    password: newPassword,
}).required().validate(data);

export const validateLogin = (data: unknown) => Joi.object<Credentials>({
    email,
    password: Joi.string().max(1024).required(),
}).required().validate(data);

export const validateProfile = (data: unknown) => Joi.object<{ name: string }>({ name }).required().validate(data);

export const validateEmailChange = (data: unknown) => Joi.object<EmailChangeInput>({
    name,
    email,
    confirmEmail: Joi.string()
        .trim()
        .lowercase()
        .valid(Joi.ref('email'))
        .required()
        .messages({ 'any.only': 'New email addresses must match' }),
    password: Joi.string().max(1024).required(),
}).required().validate(data);

export const validateEmailChangeVerification = (data: unknown) => Joi.object<EmailChangeVerification>({
    changeToken: Joi.string().hex().length(64).required(),
    currentCode: Joi.string()
        .pattern(/^\d{6}$/)
        .required()
        .messages({ 'string.pattern.base': 'Enter the six-digit code sent to your current email' }),
    newCode: Joi.string()
        .pattern(/^\d{6}$/)
        .required()
        .messages({ 'string.pattern.base': 'Enter the six-digit code sent to your new email' }),
}).required().validate(data);

export const validateOtp = (data: unknown) => Joi.object<OtpInput>({
    email,
    registrationToken: Joi.string().hex().length(64).required(),
    otp: Joi.string()
        .pattern(/^\d{6}$/)
        .required()
        .messages({ 'string.pattern.base': 'Enter a six-digit registration code' }),
}).required().validate(data);

export const validateRegistrationResend = (data: unknown) => Joi.object<RegistrationResend>({
    email,
    registrationToken: Joi.string().hex().length(64).required(),
}).required().validate(data);
