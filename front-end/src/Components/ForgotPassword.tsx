import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { LuArrowLeft, LuArrowRight, LuCircleAlert, LuCircleCheck, LuLoaderCircle, LuLockKeyhole, LuMail } from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { emailSchema, newPasswordSchema } from '../Validation/Credentials';
import AuthLayout from './AuthLayout';
import PasswordField from './PasswordField';
import { MessageResponse } from './Types/Type';

interface PendingReset {
    email: string;
    resetToken: string;
    requestedAt: number;
}

const storageKey = 'income-calculator-pending-password-reset';
const codeLifetime = 10 * 60_000;
const resendDelay = 60_000;

function readReset(): PendingReset | null {
    try {
        const raw = window.sessionStorage.getItem(storageKey);
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (typeof value?.email === 'string' && typeof value.resetToken === 'string' && /^[a-f0-9]{64}$/i.test(value.resetToken)
            && typeof value.requestedAt === 'number' && Date.now() - value.requestedAt < codeLifetime) return value;
        window.sessionStorage.removeItem(storageKey);
    } catch { /* Session storage may be unavailable. */ }
    return null;
}

async function requestCode(email: string): Promise<PendingReset> {
    const { resetToken } = await apiRequest<MessageResponse & { resetToken: string }>('auth/password-resets', {
        method: 'POST', body: { email }, authenticated: false,
    });
    return { email, resetToken, requestedAt: Date.now() };
}

function ResetError({ message }: { message: unknown }) {
    return typeof message === 'string'
        ? <div className="auth-submit-error" role="alert"><LuCircleAlert aria-hidden="true" /><span>{message}</span></div>
        : null;
}

function RequestReset({ initialEmail, onRequest }: { initialEmail: string; onRequest: (pending: PendingReset) => void }) {
    const form = useFormik({
        initialValues: { email: initialEmail },
        validateOnBlur: false,
        validationSchema: yup.object({ email: emailSchema }),
        onSubmit: async ({ email }, { setStatus }) => {
            setStatus(undefined);
            try {
                onRequest(await requestCode(email.trim().toLowerCase()));
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });
    const emailError = form.submitCount > 0 && form.errors.email;
    return (
        <>
            <div className="auth-verify-icon"><LuLockKeyhole aria-hidden="true" /></div>
            <div className="auth-heading auth-verify-heading">
                <h1 id="auth-heading">Forgot your password?</h1>
                <p>Enter the email address you use to sign in. We’ll send a six-digit reset code if it matches an account.</p>
            </div>
            <form className="auth-form" onSubmit={form.handleSubmit} noValidate aria-busy={form.isSubmitting}>
                <div className="auth-field">
                    <label htmlFor="reset-email">Email address</label>
                    <div className="auth-input" data-invalid={!!emailError}>
                        <LuMail className="auth-field-icon" aria-hidden="true" />
                        <input {...form.getFieldProps('email')} id="reset-email" type="email" autoComplete="username"
                            autoCapitalize="none" spellCheck={false} placeholder="you@example.com" required autoFocus
                            readOnly={form.isSubmitting} aria-invalid={!!emailError} aria-describedby={emailError ? 'reset-email-error' : undefined}
                            onChange={event => { form.setStatus(undefined); form.handleChange(event); }} />
                    </div>
                    {emailError && <p id="reset-email-error" role="alert" className="auth-field-error">{emailError}</p>}
                </div>
                <ResetError message={form.status} />
                <button type="submit" className="auth-submit" disabled={form.isSubmitting}>
                    {form.isSubmitting ? <><LuLoaderCircle className="auth-spinner" aria-hidden="true" />Requesting code...</> : <>Send reset code<LuArrowRight aria-hidden="true" /></>}
                </button>
            </form>
            <p className="auth-switch"><Link to="/">Back to sign in</Link></p>
        </>
    );
}

interface ConfirmResetProps {
    pending: PendingReset;
    onRequest: (pending: PendingReset) => void;
    onChangeEmail: () => void;
    onSuccess: () => void;
}

function ConfirmReset({ pending, onRequest, onChangeEmail, onSuccess }: ConfirmResetProps) {
    const [now, setNow] = useState(Date.now);
    const [resending, setResending] = useState(false);
    const [notice, setNotice] = useState('');
    const expired = now >= pending.requestedAt + codeLifetime;
    const resendWait = Math.max(0, Math.ceil((pending.requestedAt + resendDelay - now) / 1000));
    const form = useFormik({
        initialValues: { otp: '', password: '', confirmPassword: '' },
        validateOnBlur: false,
        validationSchema: yup.object({
            otp: yup.string().matches(/^\d{6}$/, 'Enter the six-digit reset code').required('Enter your reset code'),
            password: newPasswordSchema(false, pending.email),
            confirmPassword: yup.string().required('Confirm your new password').oneOf([yup.ref('password')], 'Passwords must match'),
        }),
        onSubmit: async ({ otp, password }, { setStatus }) => {
            if (resending || expired) return;
            setStatus(undefined);
            try {
                await apiRequest('auth/password-resets/confirm', {
                    method: 'POST', authenticated: false, body: { email: pending.email, resetToken: pending.resetToken, otp, password },
                });
                onSuccess();
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    async function resend() {
        if (resending || form.isSubmitting || resendWait) return;
        setResending(true);
        setNotice('');
        form.setStatus(undefined);
        try {
            const next = await requestCode(pending.email);
            setNow(next.requestedAt);
            onRequest(next);
            await form.setFieldValue('otp', '', false);
            setNotice('If an account uses this email address, a new code will be sent. Use the latest email.');
        } catch (error) {
            form.setStatus(errorMessage(error));
        } finally {
            setResending(false);
        }
    }

    const busy = form.isSubmitting || resending;
    const codeError = form.submitCount > 0 && form.errors.otp;
    const passwordError = form.submitCount > 0 && form.errors.password;
    const confirmationError = form.submitCount > 0 && form.errors.confirmPassword;

    return (
        <>
            <div className="auth-heading auth-verify-heading">
                <h1 id="auth-heading">Reset your password</h1>
                <p>If an account uses this address, a reset code will be sent. Enter the code and choose a new password.</p>
            </div>
            <div className="auth-verify-recipient">
                <LuMail aria-hidden="true" />
                <div><span>Reset email</span><strong>{pending.email}</strong></div>
            </div>
            <form className="auth-form" noValidate onSubmit={form.handleSubmit} aria-busy={busy}>
                <input type="text" name="username" autoComplete="username" value={pending.email} readOnly hidden />
                <div className="auth-field">
                    <label htmlFor="reset-otp">Reset code</label>
                    <input {...form.getFieldProps('otp')} id="reset-otp" type="text" inputMode="numeric" autoComplete="one-time-code"
                        className="auth-otp-input" placeholder="••••••" required autoFocus readOnly={busy}
                        aria-invalid={!!codeError} aria-describedby={codeError ? 'reset-otp-hint reset-otp-error' : 'reset-otp-hint'}
                        onChange={event => {
                            form.setStatus(undefined);
                            void form.setFieldValue('otp', event.target.value.replace(/[^0-9]/g, '').slice(0, 6));
                        }} />
                    <p id="reset-otp-hint" className="auth-verify-expiry" role="status">
                        {expired ? 'Your code has expired. Request another code below.' : 'Your code expires after 10 minutes.'}
                    </p>
                    {codeError && <p id="reset-otp-error" role="alert" className="auth-field-error">{codeError}</p>}
                </div>
                <PasswordField label="New password" error={passwordError} includeName={false}
                    checklist={{ password: form.values.password, email: pending.email, name: '' }}
                    input={{ ...form.getFieldProps('password'), id: 'reset-password', autoComplete: 'new-password', readOnly: busy,
                        onChange: event => { form.setStatus(undefined); form.handleChange(event); } }} />
                <PasswordField label="Confirm new password" error={confirmationError}
                    input={{ ...form.getFieldProps('confirmPassword'), id: 'reset-password-confirmation', autoComplete: 'new-password', readOnly: busy,
                        onChange: event => { form.setStatus(undefined); form.handleChange(event); } }} />
                <ResetError message={form.status} />
                <button type="submit" className="auth-submit" disabled={busy || expired}>
                    {form.isSubmitting ? <><LuLoaderCircle className="auth-spinner" aria-hidden="true" />Updating password...</> : <>Reset password<LuArrowRight aria-hidden="true" /></>}
                </button>
            </form>
            <div className="auth-verify-help">
                <h2>Didn't receive a code?</h2>
                <p>Check your spam folder and make sure your email address is correct.</p>
                <button type="button" className="auth-resend-button" disabled={busy || resendWait > 0} onClick={resend}>
                    {resending ? 'Requesting code...' : resendWait > 0 ? `Resend code in ${resendWait}s` : 'Resend code'}
                </button>
                {notice && <p className="auth-resend-notice" role="status">{notice}</p>}
                <button type="button" className="auth-reset-back" disabled={busy} onClick={onChangeEmail}>
                    <LuArrowLeft aria-hidden="true" /> Change email
                </button>
            </div>
        </>
    );
}

export default function ForgotPassword({ onReset }: { onReset: () => void }) {
    const { state } = useLocation();
    const [pending, setPending] = useState(readReset);
    const [email, setEmail] = useState(() => typeof state?.email === 'string' ? state.email : '');
    const [completed, setCompleted] = useState(false);

    function updateReset(value: PendingReset | null) {
        setPending(value);
        try {
            if (value) window.sessionStorage.setItem(storageKey, JSON.stringify(value));
            else window.sessionStorage.removeItem(storageKey);
        } catch { /* Session storage may be unavailable. */ }
    }

    return (
        <AuthLayout>
            {completed ? (
                <>
                    <div className="auth-verify-icon"><LuCircleCheck aria-hidden="true" /></div>
                    <div className="auth-heading auth-verify-heading" role="status">
                        <h1 id="auth-heading">Password updated</h1>
                        <p>Existing sessions were signed out. You can now sign in with your new password.</p>
                    </div>
                    <Link className="auth-submit" to="/" replace>Back to sign in<LuArrowRight aria-hidden="true" /></Link>
                </>
            ) : pending ? (
                <ConfirmReset pending={pending} onRequest={updateReset} onChangeEmail={() => { setEmail(pending.email); updateReset(null); }}
                    onSuccess={() => { updateReset(null); setCompleted(true); onReset(); }} />
            ) : <RequestReset initialEmail={email} onRequest={updateReset} />}
        </AuthLayout>
    );
}
