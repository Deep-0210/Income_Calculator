import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useFormik } from 'formik';
import * as yup from 'yup';
import {
    LuArrowLeft,
    LuArrowRight,
    LuCircleAlert,
    LuClock3,
    LuLoaderCircle,
    LuMail,
    LuMailCheck,
} from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { sanitizeOtpInput } from '../Utils/browser';
import AuthLayout from './AuthLayout';
import { PendingRegistration, SessionResponse, UserProfile } from './Types/Type';

interface CheckOtpProps {
    registration: PendingRegistration | null;
    onRegistration: (registration: PendingRegistration) => void;
    onAuthenticated: (profile: UserProfile) => void;
    onCancel: () => void;
}

const CODE_LIFETIME_MS = 10 * 60_000;
const RESEND_DELAY_MS = 60_000;

export default function CheckOtp({ registration, onRegistration, onAuthenticated, onCancel }: CheckOtpProps) {
    const navigate = useNavigate();
    const [now, setNow] = useState(Date.now);
    const [resending, setResending] = useState(false);
    const [notice, setNotice] = useState('');

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    const form = useFormik({
        initialValues: { otp: '' },
        validateOnBlur: false,
        validationSchema: yup.object({
            otp: yup.string().matches(/^\d{6}$/, 'Enter a six-digit code').required('Code is required'),
        }),
        onSubmit: async ({ otp }, { setStatus }) => {
            if (!registration) return;
            setStatus(undefined);
            try {
                const result = await apiRequest<SessionResponse>('auth/registrations/verify', {
                    method: 'POST',
                    body: { email: registration.email, registrationToken: registration.registrationToken, otp },
                    authenticated: false,
                });
                onAuthenticated(result.user);
                navigate('/dashboard', { replace: true });
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    if (!registration) return <Navigate to="/sign-up" replace />;

    const codeError = form.submitCount > 0 && form.errors.otp;
    const resendWaitSeconds = Math.max(0, Math.ceil((registration.requestedAt + RESEND_DELAY_MS - now) / 1000));
    const expired = now >= registration.requestedAt + CODE_LIFETIME_MS;

    async function resend() {
        if (!registration || resendWaitSeconds || expired || resending || form.isSubmitting) return;
        setResending(true);
        setNotice('');
        form.setStatus(undefined);
        try {
            await apiRequest('auth/registrations/resend', {
                method: 'POST',
                body: { email: registration.email, registrationToken: registration.registrationToken },
                authenticated: false,
            });
            const requestedAt = Date.now();
            setNow(requestedAt);
            onRegistration({ ...registration, requestedAt });
            form.resetForm();
            setNotice('If your registration is eligible, a new code has been sent. Check your inbox.');
        } catch (error) {
            form.setStatus(errorMessage(error));
        } finally {
            setResending(false);
        }
    }

    return (
        <AuthLayout>
            <div className="auth-verify-icon"><LuMailCheck aria-hidden="true" /></div>
            <div className="auth-heading auth-verify-heading">
                <h1 id="auth-heading">Verify your email</h1>
                <p>Enter the six-digit registration code from your inbox to finish creating your account.</p>
            </div>
            <div className="auth-verify-recipient">
                <LuMail aria-hidden="true" />
                <div>
                    <span>Verification email</span>
                    <strong>{registration.email}</strong>
                </div>
            </div>
            <form className="auth-form" onSubmit={form.handleSubmit} noValidate aria-busy={form.isSubmitting}>
                <div className="auth-field">
                    <label htmlFor="otp">Registration code</label>
                    <input
                        {...form.getFieldProps('otp')}
                        id="otp"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="••••••"
                        required
                        autoFocus
                        className="auth-otp-input"
                        readOnly={form.isSubmitting || resending}
                        aria-invalid={!!codeError}
                        aria-describedby={codeError ? 'otp-hint otp-error' : 'otp-hint'}
                        onChange={event => {
                            form.setStatus(undefined);
                            void form.setFieldValue('otp', sanitizeOtpInput(event.target.value));
                        }}
                    />
                    <p id="otp-hint" className="auth-verify-expiry">
                        <LuClock3 aria-hidden="true" />Code expires 10 minutes after it was requested.
                    </p>
                    {codeError && <p id="otp-error" role="alert" className="auth-field-error">{codeError}</p>}
                </div>
                {typeof form.status === 'string' && (
                    <div className="auth-submit-error" role="alert">
                        <LuCircleAlert aria-hidden="true" />
                        <span>{form.status}</span>
                    </div>
                )}
                <button type="submit" disabled={form.isSubmitting || resending || expired} className="auth-submit">
                    {form.isSubmitting ? (
                        <><LuLoaderCircle aria-hidden="true" className="auth-spinner" />Verifying...</>
                    ) : (
                        <>Verify email<LuArrowRight aria-hidden="true" /></>
                    )}
                </button>
            </form>
            <div className="auth-verify-help">
                <h2>Didn't receive the code?</h2>
                <p>
                    {expired
                        ? 'Your verification request has expired. Return to signup to start again.'
                        : 'Check your spam or junk folder, or request another code.'}
                </p>
                {!expired && (
                    <button
                        type="button"
                        className="auth-resend-button"
                        disabled={resending || form.isSubmitting || resendWaitSeconds > 0}
                        onClick={resend}
                    >
                        {resending
                            ? 'Sending code...'
                            : resendWaitSeconds > 0
                                ? `Resend code in ${resendWaitSeconds}s`
                                : 'Resend code'}
                    </button>
                )}
                {notice && <p className="auth-resend-notice" role="status">{notice}</p>}
                <Link to="/sign-up" onClick={onCancel}>
                    <LuArrowLeft aria-hidden="true" />
                    {expired ? 'Return to signup' : 'Change email or restart signup'}
                </Link>
            </div>
        </AuthLayout>
    );
}
