import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { LuArrowRight, LuCircle, LuCircleAlert, LuCircleCheck, LuEye, LuEyeOff, LuLoaderCircle, LuLockKeyhole, LuMail, LuUserRound } from 'react-icons/lu';
import { errorMessage } from '../Service/Service';
import { Credentials, RegistrationCredentials } from './Types/Type';
import { nameSchema } from '../Validation/Name';
import AuthLayout from './AuthLayout';

const loginPassword = yup.string().max(1024, 'Password is too long').required('Password is required');

type PasswordRequirement = {
    label: string;
    message: string;
    check: (values: RegistrationCredentials) => boolean;
};

const passwordRequirements: PasswordRequirement[] = [
    { label: 'At least 8 characters', message: 'Use at least 8 characters', check: ({ password }) => Array.from(password).length >= 8 },
    { label: 'One uppercase letter', message: 'Include an uppercase letter', check: ({ password }) => /\p{Lu}/u.test(password) },
    { label: 'One lowercase letter', message: 'Include a lowercase letter', check: ({ password }) => /\p{Ll}/u.test(password) },
    { label: 'One number', message: 'Include a number', check: ({ password }) => /\p{Nd}/u.test(password) },
    { label: 'One special character', message: 'Include a special character', check: ({ password }) => /[\p{P}\p{S}]/u.test(password) },
    { label: 'No name or email username', message: 'Avoid your name or email username', check: ({ password, name, email }) => !containsPersonalInfo(password, name, email) },
    { label: 'At most 72 UTF-8 bytes', message: 'Password must be at most 72 UTF-8 bytes', check: ({ password }) => new TextEncoder().encode(password).length <= 72 },
];

const registrationPassword = loginPassword.test('requirements', (password, context) => {
    const { name = '', email = '' } = context.parent;
    const unmet = passwordRequirements.find(requirement => !requirement.check({ password, name, email }));
    return unmet ? context.createError({ message: unmet.message }) : true;
});
const emailSchema = yup.string().trim().email('Enter a valid email address').max(254).required('Email is required');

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

type CredentialsFormProps =
    | { registration: true; onSubmit: (values: RegistrationCredentials) => Promise<void> }
    | { registration?: false; onSubmit: (values: Credentials) => Promise<void> };

export default function CredentialsForm(props: CredentialsFormProps) {
    const registration = props.registration === true;
    const [showPassword, setShowPassword] = useState(false);
    const nameInput = useRef<HTMLInputElement>(null);
    const emailInput = useRef<HTMLInputElement>(null);
    const passwordInput = useRef<HTMLInputElement>(null);
    const handledSubmit = useRef(0);
    const form = useFormik<RegistrationCredentials>({
        initialValues: { name: '', email: '', password: '' },
        validateOnBlur: false,
        validationSchema: yup.object({
            name: registration ? nameSchema : yup.string(),
            email: emailSchema,
            password: registration ? registrationPassword : loginPassword,
        }),
        onSubmit: async (values, { resetForm, setStatus }) => {
            setStatus(undefined);
            try {
                const credentials = { email: values.email.trim().toLowerCase(), password: values.password };
                if (props.registration) await props.onSubmit({ ...credentials, name: values.name.trim() });
                else await props.onSubmit(credentials);
                resetForm();
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    const nameError = form.submitCount > 0 && form.errors.name;
    const emailError = form.submitCount > 0 && form.errors.email;
    const passwordError = form.submitCount > 0 && form.errors.password;

    useEffect(() => {
        if (form.isSubmitting || form.isValidating || handledSubmit.current === form.submitCount) return;
        handledSubmit.current = form.submitCount;
        if (registration && form.errors.name) nameInput.current?.focus();
        else if (form.errors.email) emailInput.current?.focus();
        else if (form.errors.password) passwordInput.current?.focus();
    }, [registration, form.errors.name, form.errors.email, form.errors.password, form.isSubmitting, form.isValidating, form.submitCount]);

    function handleChange(event: ChangeEvent<HTMLInputElement>) {
        if (form.status) form.setStatus(undefined);
        form.handleChange(event);
    }

    return (
        <AuthLayout>
            <div className="auth-heading">
                <h1 id="auth-heading">{registration ? 'Create your account' : 'Welcome back'}</h1>
                <p>{registration ? 'Enter your details to get an email verification code.' : 'Sign in to continue to your account.'}</p>
            </div>
            <form className="auth-form" onSubmit={form.handleSubmit} noValidate aria-busy={form.isSubmitting}>
                {registration && <div className="auth-field">
                    <label htmlFor="name">Full name</label>
                    <div className="auth-input" data-invalid={!!nameError}>
                        <LuUserRound aria-hidden="true" className="auth-field-icon" />
                        <input {...form.getFieldProps('name')} ref={nameInput} id="name" type="text" autoComplete="name" maxLength={100} placeholder="Enter your full name" required readOnly={form.isSubmitting} onChange={handleChange} aria-invalid={!!nameError} aria-describedby={nameError ? 'name-error' : undefined} />
                    </div>
                    {nameError && <p id="name-error" role="alert" className="auth-field-error">{nameError}</p>}
                </div>}
                <div className="auth-field">
                    <label htmlFor="email">Email address</label>
                    <div className="auth-input" data-invalid={!!emailError}>
                        <LuMail aria-hidden="true" className="auth-field-icon" />
                        <input
                            {...form.getFieldProps('email')}
                            ref={emailInput} type="email" id="email" autoComplete={registration ? 'email' : 'username'}
                            autoCapitalize="none" spellCheck={false} placeholder="you@example.com" required
                            readOnly={form.isSubmitting} onChange={handleChange}
                            aria-invalid={!!emailError} aria-describedby={emailError ? 'email-error' : undefined}
                        />
                    </div>
                    {emailError && <p id="email-error" role="alert" className="auth-field-error">{emailError}</p>}
                </div>
                <div className="auth-field">
                    <label htmlFor="password">Password</label>
                    <div className="auth-input" data-invalid={!!passwordError}>
                        <LuLockKeyhole aria-hidden="true" className="auth-field-icon" />
                        <input
                            {...form.getFieldProps('password')}
                            ref={passwordInput} type={showPassword ? 'text' : 'password'} id="password"
                            autoComplete={registration ? 'new-password' : 'current-password'} required
                            autoCapitalize="none" spellCheck={false} placeholder="Enter your password"
                            readOnly={form.isSubmitting} onChange={handleChange}
                            aria-invalid={!!passwordError}
                            aria-describedby={[registration && 'password-requirements', passwordError && 'password-error'].filter(Boolean).join(' ') || undefined}
                        />
                        <button type="button" className="auth-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>
                            {showPassword ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
                        </button>
                    </div>
                    {registration && (
                        <ul id="password-requirements" className="auth-password-requirements" aria-label="Password requirements">
                            {passwordRequirements.map(requirement => {
                                const met = !!form.values.password && requirement.check(form.values);
                                return (
                                    <li key={requirement.label} data-met={met}>
                                        {met ? <LuCircleCheck aria-hidden="true" /> : <LuCircle aria-hidden="true" />}
                                        <span><span className="sr-only">{met ? 'Met: ' : 'Not met: '}</span>{requirement.label}</span>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {passwordError && <p id="password-error" role="alert" className="auth-field-error">{passwordError}</p>}
                </div>
                {typeof form.status === 'string' && (
                    <div className="auth-submit-error" role="alert">
                        <LuCircleAlert aria-hidden="true" />
                        <span>{form.status}</span>
                    </div>
                )}
                <button className="auth-submit" type="submit" disabled={form.isSubmitting}>
                    {form.isSubmitting ? (
                        <><LuLoaderCircle aria-hidden="true" className="auth-spinner" />{registration ? 'Sending code...' : 'Signing in...'}</>
                    ) : (
                        <>{registration ? 'Send verification code' : 'Sign in'}<LuArrowRight aria-hidden="true" /></>
                    )}
                </button>
            </form>
            <p className="auth-switch">
                {registration ? 'Already have an account?' : 'New here?'}{' '}
                <Link to={registration ? '/' : '/sign-up'}>{registration ? 'Sign in' : 'Create an account'}</Link>
            </p>
        </AuthLayout>
    );
}
