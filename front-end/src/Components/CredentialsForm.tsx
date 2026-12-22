import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { LuArrowRight, LuArrowRightLeft, LuChartNoAxesCombined, LuCircleAlert, LuEye, LuEyeOff, LuLoaderCircle, LuLockKeyhole, LuMail, LuUserRound } from 'react-icons/lu';
import { errorMessage } from '../Service/Service';
import { Credentials, RegistrationCredentials } from './Types/Type';
import { nameSchema } from '../Validation/Name';
import ThemeToggle from '../Theme';
import './CredentialsForm.css';

const loginPassword = yup.string().max(1024, 'Password is too long').required('Password is required');
const registrationPassword = loginPassword.test('length', 'Use at least 15 characters', value => Array.from(value).length >= 15)
    .test('bytes', 'Password must be at most 72 UTF-8 bytes', value => new TextEncoder().encode(value).length <= 72);
const emailSchema = yup.string().trim().email('Enter a valid email address').max(254).required('Email is required');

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

    const nameError = form.touched.name && form.errors.name;
    const emailError = form.touched.email && form.errors.email;
    const passwordError = form.touched.password && form.errors.password;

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
        <main className="auth-page">
            <div className="auth-theme-control"><ThemeToggle /></div>
            <aside className="auth-intro" aria-label="About Income Calculator">
                <div className="auth-brand">
                    <span className="auth-brand-icon"><img src="/logo192.png" alt="" width={44} height={44} /></span>
                    <span>Income Calculator</span>
                </div>
                <div className="auth-intro-copy">
                    <h2>Know where your <span>money goes.</span></h2>
                    <p>Keep your income and everyday spending organized in one place.</p>
                    <ul className="auth-features">
                        <li><span><LuArrowRightLeft aria-hidden="true" /></span>Record income and expenses</li>
                        <li><span><LuChartNoAxesCombined aria-hidden="true" /></span>Review your monthly totals</li>
                    </ul>
                </div>
                <div className="auth-intro-decoration" aria-hidden="true" />
            </aside>

            <section className="auth-main" aria-labelledby="auth-heading">
                <div className="auth-panel">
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
                                    aria-describedby={[registration && 'password-hint', passwordError && 'password-error'].filter(Boolean).join(' ') || undefined}
                                />
                                <button type="button" className="auth-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>
                                    {showPassword ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
                                </button>
                            </div>
                            {registration && <p id="password-hint" className="auth-field-hint">Use at least 15 characters, up to 72 UTF-8 bytes.</p>}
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
                </div>
            </section>
        </main>
    );
}
