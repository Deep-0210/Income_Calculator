import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import {
    LuArrowLeft,
    LuArrowRight,
    LuCircleAlert,
    LuCircleCheck,
    LuLoaderCircle,
    LuLockKeyhole,
    LuMail,
} from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { readSessionJson, sanitizeOtpInput, writeSessionJson } from '../Utils/browser';
import { emailSchema, newPasswordSchema } from '../Validation/Credentials';
import AuthLayout from './AuthLayout';
import PasswordField from './PasswordField';
import { MessageResponse } from './Types/Type';

interface PendingReset {
    email: string;
    resetToken: string;
    requestedAt: number;
}

const RESET_STORAGE_KEY = 'income-calculator-pending-password-reset';
const CODE_LIFETIME_MS = 10 * 60_000;
const RESEND_DELAY_MS = 60_000;

function isValidPendingReset(value: unknown): value is PendingReset {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Partial<PendingReset>;
    return (
        typeof candidate.email === 'string'
        && typeof candidate.resetToken === 'string'
        && /^[a-f0-9]{64}$/i.test(candidate.resetToken)
        && typeof candidate.requestedAt === 'number'
        && Date.now() - candidate.requestedAt < CODE_LIFETIME_MS
    );
}

async function requestResetCode(email: string): Promise<PendingReset> {
    const { resetToken } = await apiRequest<MessageResponse & { resetToken: string }>('auth/password-resets', {
        method: 'POST',
        body: { email },
        authenticated: false,
    });
    return { email, resetToken, requestedAt: Date.now() };
}

function SubmitError({ message }: { message: unknown }) {
    if (typeof message !== 'string') return null;
    return (
        <div className="auth-submit-error" role="alert">
            <LuCircleAlert aria-hidden="true" />
            <span>{message}</span>
        </div>
    );
}

function RequestResetStep({
    initialEmail,
    onRequest,
}: {
    initialEmail: string;
    onRequest: (pending: PendingReset) => void;
}) {
    const form = useFormik({
        initialValues: { email: initialEmail },
        validateOnBlur: false,
        validationSchema: yup.object({ email: emailSchema }),
        onSubmit: async ({ email }, { setStatus }) => {
            setStatus(undefined);
            try {
                onRequest(await requestResetCode(email.trim().toLowerCase()));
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
                        <input
                            {...form.getFieldProps('email')}
                            id="reset-email"
                            type="email"
                            autoComplete="username"
                            autoCapitalize="none"
                            spellCheck={false}
                            placeholder="you@example.com"
                            required
                            autoFocus
                            readOnly={form.isSubmitting}
                            aria-invalid={!!emailError}
                            aria-describedby={emailError ? 'reset-email-error' : undefined}
                            onChange={event => {
                                form.setStatus(undefined);
                                form.handleChange(event);
                            }}
                        />
                    </div>
                    {emailError && <p id="reset-email-error" role="alert" className="auth-field-error">{emailError}</p>}
                </div>
                <SubmitError message={form.status} />
                <button type="submit" className="auth-submit" disabled={form.isSubmitting}>
                    {form.isSubmitting ? (
                        <><LuLoaderCircle className="auth-spinner" aria-hidden="true" />Requesting code...</>
                    ) : (
                        <>Send reset code<LuArrowRight aria-hidden="true" /></>
                    )}
                </button>
            </form>
            <p className="auth-switch"><Link to="/">Back to sign in</Link></p>
        </>
    );
}

function ConfirmResetStep({
    pending,
    onRequest,
    onChangeEmail,
    onSuccess,
}: {
    pending: PendingReset;
    onRequest: (pending: PendingReset) => void;
    onChangeEmail: () => void;
    onSuccess: () => void;
}) {
    const [now, setNow] = useState(Date.now);
    const [resending, setResending] = useState(false);
    const [notice, setNotice] = useState('');

    const expired = now >= pending.requestedAt + CODE_LIFETIME_MS;
    const resendWaitSeconds = Math.max(0, Math.ceil((pending.requestedAt + RESEND_DELAY_MS - now) / 1000));

    const form = useFormik({
        initialValues: { otp: '', password: '', confirmPassword: '' },
        validateOnBlur: false,
        validationSchema: yup.object({
            otp: yup.string().matches(/^\d{6}$/, 'Enter the six-digit reset code').required('Enter your reset code'),
            password: newPasswordSchema(false, pending.email),
            confirmPassword: yup
                .string()
                .required('Confirm your new password')
                .oneOf([yup.ref('password')], 'Passwords must match'),
        }),
        onSubmit: async ({ otp, password }, { setStatus }) => {
            if (resending || expired) return;
            setStatus(undefined);
            try {
                await apiRequest('auth/password-resets/confirm', {
                    method: 'POST',
                    authenticated: false,
                    body: { email: pending.email, resetToken: pending.resetToken, otp, password },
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
        if (resending || form.isSubmitting || resendWaitSeconds) return;
        setResending(true);
        setNotice('');
        form.setStatus(undefined);
        try {
            const next = await requestResetCode(pending.email);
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
                    <input
                        {...form.getFieldProps('otp')}
                        id="reset-otp"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        className="auth-otp-input"
                        placeholder="••••••"
                        required
                        autoFocus
                        readOnly={busy}
                        aria-invalid={!!codeError}
                        aria-describedby={codeError ? 'reset-otp-hint reset-otp-error' : 'reset-otp-hint'}
                        onChange={event => {
                            form.setStatus(undefined);
                            void form.setFieldValue('otp', sanitizeOtpInput(event.target.value));
                        }}
                    />
                    <p id="reset-otp-hint" className="auth-verify-expiry" role="status">
                        {expired ? 'Your code has expired. Request another code below.' : 'Your code expires after 10 minutes.'}
                    </p>
                    {codeError && <p id="reset-otp-error" role="alert" className="auth-field-error">{codeError}</p>}
                </div>
                <PasswordField
                    label="New password"
                    error={passwordError}
                    includeName={false}
                    checklist={{ password: form.values.password, email: pending.email, name: '' }}
                    input={{
                        ...form.getFieldProps('password'),
                        id: 'reset-password',
                        autoComplete: 'new-password',
                        readOnly: busy,
                        onChange: event => {
                            form.setStatus(undefined);
                            form.handleChange(event);
                        },
                    }}
                />
                <PasswordField
                    label="Confirm new password"
                    error={confirmationError}
                    input={{
                        ...form.getFieldProps('confirmPassword'),
                        id: 'reset-password-confirmation',
                        autoComplete: 'new-password',
                        readOnly: busy,
                        onChange: event => {
                            form.setStatus(undefined);
                            form.handleChange(event);
                        },
                    }}
                />
                <SubmitError message={form.status} />
                <button type="submit" className="auth-submit" disabled={busy || expired}>
                    {form.isSubmitting ? (
                        <><LuLoaderCircle className="auth-spinner" aria-hidden="true" />Updating password...</>
                    ) : (
                        <>Reset password<LuArrowRight aria-hidden="true" /></>
                    )}
                </button>
            </form>
            <div className="auth-verify-help">
                <h2>Didn't receive a code?</h2>
                <p>Check your spam folder and make sure your email address is correct.</p>
                <button
                    type="button"
                    className="auth-resend-button"
                    disabled={busy || resendWaitSeconds > 0}
                    onClick={resend}
                >
                    {resending
                        ? 'Requesting code...'
                        : resendWaitSeconds > 0
                            ? `Resend code in ${resendWaitSeconds}s`
                            : 'Resend code'}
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
    const [pending, setPending] = useState<PendingReset | null>(() => (
        readSessionJson(RESET_STORAGE_KEY, isValidPendingReset)
    ));
    const [email, setEmail] = useState(() => (typeof state?.email === 'string' ? state.email : ''));
    const [completed, setCompleted] = useState(false);

    function updateReset(value: PendingReset | null) {
        setPending(value);
        writeSessionJson(RESET_STORAGE_KEY, value);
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
                    <Link className="auth-submit" to="/" replace>
                        Back to sign in<LuArrowRight aria-hidden="true" />
                    </Link>
                </>
            ) : pending ? (
                <ConfirmResetStep
                    pending={pending}
                    onRequest={updateReset}
                    onChangeEmail={() => {
                        setEmail(pending.email);
                        updateReset(null);
                    }}
                    onSuccess={() => {
                        updateReset(null);
                        setCompleted(true);
                        onReset();
                    }}
                />
            ) : (
                <RequestResetStep initialEmail={email} onRequest={updateReset} />
            )}
        </AuthLayout>
    );
}
