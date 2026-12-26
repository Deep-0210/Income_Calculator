import { ChangeEvent, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { LuArrowRight, LuCircleAlert, LuLoaderCircle, LuMail, LuUserRound } from 'react-icons/lu';
import { errorMessage } from '../Service/Service';
import { Credentials, RegistrationCredentials } from './Types/Type';
import { nameSchema } from '../Validation/Name';
import { emailSchema, loginPassword, newPasswordSchema } from '../Validation/Credentials';
import AuthLayout from './AuthLayout';
import PasswordField from './PasswordField';

const registrationPassword = newPasswordSchema(true);

type CredentialsFormProps =
    | { registration: true; onSubmit: (values: RegistrationCredentials) => Promise<void> }
    | { registration?: false; onSubmit: (values: Credentials) => Promise<void> };

export default function CredentialsForm(props: CredentialsFormProps) {
    const registration = props.registration === true;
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
                <PasswordField
                    label="Password"
                    input={{
                        ...form.getFieldProps('password'),
                        id: 'password', ref: passwordInput,
                        autoComplete: registration ? 'new-password' : 'current-password',
                        placeholder: 'Enter your password', readOnly: form.isSubmitting, onChange: handleChange,
                    }}
                    error={passwordError}
                    checklist={registration ? form.values : undefined}
                    action={!registration && <Link to="/forgot-password" state={{ email: form.values.email }}>Forgot password?</Link>}
                />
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
