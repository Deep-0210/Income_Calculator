import { useState } from 'react';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { ApiError, apiRequest, errorMessage } from '../Service/Service';
import { sanitizeOtpInput } from '../Utils/browser';
import { nameSchema } from '../Validation/Name';
import { UserProfile } from './Types/Type';

interface ProfileEditorProps {
    profile: UserProfile;
    onSaved: (profile: UserProfile) => void;
    onCancel: () => void;
}

interface PendingEmailChange {
    email: string;
    changeToken: string;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

function EmailChangeVerification({
    currentEmail,
    pending,
    onSaved,
    onBack,
    onCancel,
}: {
    currentEmail: string;
    pending: PendingEmailChange;
    onSaved: ProfileEditorProps['onSaved'];
    onBack: () => void;
    onCancel: () => void;
}) {
    const codeSchema = yup.string().matches(/^\d{6}$/, 'Enter a six-digit code').required('Code is required');
    const form = useFormik({
        initialValues: { currentCode: '', newCode: '' },
        validateOnBlur: false,
        validationSchema: yup.object({ currentCode: codeSchema, newCode: codeSchema }),
        onSubmit: async (values, { setStatus }) => {
            setStatus(undefined);
            try {
                const updated = await apiRequest<UserProfile>('users/me/email-change/verify', {
                    method: 'POST',
                    body: { changeToken: pending.changeToken, ...values },
                });
                onSaved(updated);
                toast.success('Email and profile updated.');
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    const codeFields = [
        { field: 'currentCode', label: 'Current email code', email: currentEmail },
        { field: 'newCode', label: 'New email code', email: pending.email },
    ] as const;

    return (
        <form onSubmit={form.handleSubmit} className="dashboard-profile-form" noValidate aria-busy={form.isSubmitting}>
            <p className="dashboard-profile-note">
                Enter the separate codes sent to your current and new email addresses. Both codes expire in 10 minutes.
            </p>
            {codeFields.map(({ field, label, email }) => {
                const error = form.submitCount > 0 && form.errors[field];
                return (
                    <div className="dashboard-field" key={field}>
                        <label htmlFor={field}>{label}</label>
                        <span id={`${field}-email`} className="dashboard-profile-address">{email}</span>
                        <input
                            id={field}
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            required
                            placeholder="000000"
                            className="dashboard-input dashboard-verification-code"
                            readOnly={form.isSubmitting}
                            aria-invalid={!!error}
                            aria-describedby={`${field}-email${error ? ` ${field}-error` : ''}`}
                            {...form.getFieldProps(field)}
                            onChange={event => {
                                form.setStatus(undefined);
                                void form.setFieldValue(field, sanitizeOtpInput(event.target.value));
                            }}
                        />
                        {error && <p id={`${field}-error`} role="alert" className="dashboard-field-error">{error}</p>}
                    </div>
                );
            })}
            {typeof form.status === 'string' && (
                <p role="alert" className="dashboard-profile-error dashboard-field-error">{form.status}</p>
            )}
            <div className="dashboard-profile-actions">
                <button type="submit" className="dashboard-primary" disabled={form.isSubmitting}>
                    {form.isSubmitting ? 'Verifying...' : 'Verify and update email'}
                </button>
                <button type="button" className="dashboard-secondary" onClick={onBack} disabled={form.isSubmitting}>
                    Edit email or resend codes
                </button>
                <button type="button" className="dashboard-secondary" onClick={onCancel} disabled={form.isSubmitting}>
                    Cancel
                </button>
            </div>
            <p className="dashboard-profile-note">
                You can request new codes after one minute. Your current email is used until verification succeeds.
            </p>
        </form>
    );
}

export default function ProfileEditor({ profile, onSaved, onCancel }: ProfileEditorProps) {
    const [pending, setPending] = useState<PendingEmailChange | null>(null);
    const [serverEmailError, setServerEmailError] = useState('');
    const hasEmailChanged = (email: string) => normalizeEmail(email) !== normalizeEmail(profile.email);

    const form = useFormik({
        initialValues: { name: profile.name ?? '', email: profile.email, confirmEmail: '', password: '' },
        validateOnBlur: false,
        validationSchema: yup.object({
            name: nameSchema,
            email: yup.string().trim().email('Enter a valid email address').max(254).required('Email is required'),
            confirmEmail: yup
                .string()
                .max(254)
                .test(
                    'email-confirmation',
                    'Re-enter the same new email address',
                    (confirmation, { parent }) => (
                        !hasEmailChanged(parent.email ?? '')
                        || (!!confirmation && normalizeEmail(confirmation) === normalizeEmail(parent.email ?? ''))
                    ),
                ),
            password: yup
                .string()
                .max(1024, 'Password is too long')
                .test(
                    'email-change-password',
                    'Enter your current password',
                    (password, { parent }) => !hasEmailChanged(parent.email ?? '') || !!password,
                ),
        }),
        onSubmit: async (values, { setStatus, setFieldValue }) => {
            setStatus(undefined);
            setServerEmailError('');
            try {
                if (hasEmailChanged(values.email)) {
                    const email = normalizeEmail(values.email);
                    const result = await apiRequest<{ changeToken: string }>('users/me/email-change', {
                        method: 'POST',
                        body: {
                            name: values.name.trim(),
                            email,
                            confirmEmail: normalizeEmail(values.confirmEmail),
                            password: values.password,
                        },
                    });
                    if (!/^[a-f0-9]{64}$/i.test(result.changeToken)) {
                        throw new ApiError('The server returned an invalid verification response.', 500);
                    }
                    void setFieldValue('password', '', false);
                    setPending({ email, changeToken: result.changeToken });
                    return;
                }

                const updated = await apiRequest<UserProfile>('users/me', {
                    method: 'PUT',
                    body: { name: values.name.trim() },
                });
                onSaved(updated);
                toast.success('Profile updated.');
            } catch (error) {
                if (error instanceof ApiError && error.status === 409) {
                    setServerEmailError(error.message);
                } else {
                    setStatus(errorMessage(error));
                }
            }
        },
    });

    const nameError = form.submitCount > 0 && form.errors.name;
    const emailError = (form.submitCount > 0 && form.errors.email) || serverEmailError || undefined;
    const confirmEmailError = form.submitCount > 0 && form.errors.confirmEmail;
    const passwordError = form.submitCount > 0 && form.errors.password;
    const changingEmail = hasEmailChanged(form.values.email);

    return (
        <section id="profile-editor" className="dashboard-panel dashboard-profile-editor" aria-labelledby="profile-heading">
            <div className="dashboard-panel-heading">
                <h2 id="profile-heading">{pending ? 'Verify your email change' : 'Your profile'}</h2>
            </div>

            {pending ? (
                <EmailChangeVerification
                    currentEmail={profile.email}
                    pending={pending}
                    onSaved={onSaved}
                    onBack={() => {
                        setPending(null);
                        form.resetForm({ values: { ...form.values, password: '' } });
                    }}
                    onCancel={onCancel}
                />
            ) : (
                <form
                    onSubmit={form.handleSubmit}
                    onChange={() => {
                        if (form.status) form.setStatus(undefined);
                    }}
                    className="dashboard-profile-form"
                    noValidate
                    aria-busy={form.isSubmitting}
                >
                    <div className="dashboard-field">
                        <label htmlFor="profile-name">Full name</label>
                        <input
                            id="profile-name"
                            type="text"
                            autoComplete="name"
                            required
                            maxLength={100}
                            autoFocus
                            readOnly={form.isSubmitting}
                            className="dashboard-input"
                            aria-invalid={!!nameError}
                            aria-describedby={nameError ? 'profile-name-error' : undefined}
                            {...form.getFieldProps('name')}
                        />
                        {nameError && <p id="profile-name-error" role="alert" className="dashboard-field-error">{nameError}</p>}
                    </div>

                    <div className="dashboard-field">
                        <label htmlFor="profile-email">Email address</label>
                        <input
                            id="profile-email"
                            type="email"
                            autoComplete="email"
                            required
                            maxLength={254}
                            readOnly={form.isSubmitting}
                            className="dashboard-input"
                            aria-invalid={!!emailError}
                            aria-describedby={emailError ? 'profile-email-error' : undefined}
                            {...form.getFieldProps('email')}
                            onChange={event => {
                                if (serverEmailError) setServerEmailError('');
                                form.handleChange(event);
                            }}
                        />
                        {emailError && <p id="profile-email-error" role="alert" className="dashboard-field-error">{emailError}</p>}
                    </div>

                    {changingEmail && (
                        <>
                            <p className="dashboard-profile-note">
                                Confirm your new email address and enter your current password. Your login email changes only after you verify both addresses.
                            </p>
                            <div className="dashboard-field">
                                <label htmlFor="profile-confirm-email">Confirm new email address</label>
                                <input
                                    id="profile-confirm-email"
                                    type="email"
                                    autoComplete="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    required
                                    maxLength={254}
                                    readOnly={form.isSubmitting}
                                    className="dashboard-input"
                                    aria-invalid={!!confirmEmailError}
                                    aria-describedby={confirmEmailError ? 'profile-confirm-email-error' : undefined}
                                    {...form.getFieldProps('confirmEmail')}
                                />
                                {confirmEmailError && (
                                    <p id="profile-confirm-email-error" role="alert" className="dashboard-field-error">
                                        {confirmEmailError}
                                    </p>
                                )}
                            </div>
                            <div className="dashboard-field">
                                <label htmlFor="profile-password">Current password</label>
                                <input
                                    id="profile-password"
                                    type="password"
                                    autoComplete="current-password"
                                    required
                                    readOnly={form.isSubmitting}
                                    className="dashboard-input"
                                    aria-invalid={!!passwordError}
                                    aria-describedby={passwordError ? 'profile-password-error' : undefined}
                                    {...form.getFieldProps('password')}
                                />
                                {passwordError && (
                                    <p id="profile-password-error" role="alert" className="dashboard-field-error">
                                        {passwordError}
                                    </p>
                                )}
                            </div>
                        </>
                    )}

                    <div className="dashboard-profile-actions">
                        <button type="submit" className="dashboard-primary" disabled={form.isSubmitting}>
                            {form.isSubmitting
                                ? (changingEmail ? 'Sending codes...' : 'Saving...')
                                : (changingEmail ? 'Send verification codes' : 'Save profile')}
                        </button>
                        <button type="button" className="dashboard-secondary" onClick={onCancel} disabled={form.isSubmitting}>
                            Cancel
                        </button>
                    </div>
                    {typeof form.status === 'string' && (
                        <p role="alert" className="dashboard-profile-error dashboard-field-error">{form.status}</p>
                    )}
                </form>
            )}
        </section>
    );
}
