import * as yup from 'yup';
import { RegistrationCredentials } from '../Components/Types/Type';

export const emailSchema = yup.string().trim().email('Enter a valid email address').max(254).required('Email is required');
export const loginPassword = yup.string().max(1024, 'Password is too long').required('Password is required');

function containsPersonalInfo(password: string, name: string, email: string): boolean {
    const normalize = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
    const compactPassword = normalize(password).replace(/[^\p{L}\p{N}]/gu, '');

    return [name, email.split('@')[0]].some(value => {
        const normalized = normalize(value);
        const parts = [normalized.replace(/[^\p{L}\p{N}]/gu, ''), ...normalized.split(/[^\p{L}]+/u)];
        // Ignore short fragments that commonly occur by chance in unrelated passwords.
        return parts.some(part => Array.from(part).length >= 3 && compactPassword.includes(part));
    });
}

type PasswordRequirement = {
    label: string;
    message: string;
    check: (values: RegistrationCredentials) => boolean;
};

const characterRequirements: PasswordRequirement[] = [
    { label: 'At least 8 characters', message: 'Use at least 8 characters', check: ({ password }) => Array.from(password).length >= 8 },
    { label: 'One uppercase letter', message: 'Include an uppercase letter', check: ({ password }) => /\p{Lu}/u.test(password) },
    { label: 'One lowercase letter', message: 'Include a lowercase letter', check: ({ password }) => /\p{Ll}/u.test(password) },
    { label: 'One number', message: 'Include a number', check: ({ password }) => /\p{Nd}/u.test(password) },
    { label: 'One special character', message: 'Include a special character', check: ({ password }) => /[\p{P}\p{S}]/u.test(password) },
];

export function passwordRequirements(includeName: boolean): PasswordRequirement[] {
    return [
        ...characterRequirements,
        {
            label: includeName ? 'No name or email username' : 'No email username',
            message: includeName ? 'Avoid your name or email username' : 'Avoid your email username',
            check: ({ password, name, email }) => !containsPersonalInfo(password, includeName ? name : '', email),
        },
        { label: 'At most 72 UTF-8 bytes', message: 'Password must be at most 72 UTF-8 bytes', check: ({ password }) => new TextEncoder().encode(password).length <= 72 },
    ];
}

export function newPasswordSchema(includeName: boolean, resetEmail?: string) {
    const requirements = passwordRequirements(includeName);
    return loginPassword.test('requirements', (password, context) => {
        const { name = '', email = resetEmail ?? '' } = context.parent;
        const unmet = requirements.find(requirement => !requirement.check({ password, name, email }));
        return unmet ? context.createError({ message: unmet.message }) : true;
    });
}
