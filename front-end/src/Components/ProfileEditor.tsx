import { useFormik } from 'formik';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { apiRequest, errorMessage } from '../Service/Service';
import { nameSchema } from '../Validation/Name';
import { UserProfile } from './Types/Type';

interface ProfileEditorProps {
    profile: UserProfile;
    onSaved: (profile: UserProfile) => void;
    onCancel: () => void;
}

export default function ProfileEditor({ profile, onSaved, onCancel }: ProfileEditorProps) {
    const form = useFormik({
        initialValues: { name: profile.name ?? '' },
        validationSchema: yup.object({ name: nameSchema }),
        onSubmit: async (values, { setStatus }) => {
            setStatus(undefined);
            try {
                const updated = await apiRequest<UserProfile>('users/me', { method: 'PUT', body: { name: values.name.trim() } });
                onSaved(updated);
                toast.success('Profile updated.');
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });
    const nameError = form.touched.name && form.errors.name;

    return (
        <section id="profile-editor" className="dashboard-panel dashboard-profile-editor" aria-labelledby="profile-heading">
            <div className="dashboard-panel-heading"><h2 id="profile-heading">Your profile</h2></div>
            <form onSubmit={form.handleSubmit} className="dashboard-profile-form" noValidate aria-busy={form.isSubmitting}>
                <div className="dashboard-field">
                    <label htmlFor="profile-name">Full name</label>
                    <input id="profile-name" type="text" autoComplete="name" required maxLength={100} autoFocus readOnly={form.isSubmitting} className="dashboard-input" aria-invalid={!!nameError} aria-describedby={nameError ? 'profile-name-error' : undefined} {...form.getFieldProps('name')} />
                    {nameError && <p id="profile-name-error" role="alert" className="dashboard-field-error">{nameError}</p>}
                </div>
                <div className="dashboard-field">
                    <label htmlFor="profile-email">Email address</label>
                    <input id="profile-email" type="email" value={profile.email} readOnly className="dashboard-input" />
                </div>
                <div className="dashboard-profile-actions">
                    <button type="submit" className="dashboard-primary" disabled={form.isSubmitting}>{form.isSubmitting ? 'Saving...' : 'Save profile'}</button>
                    <button type="button" className="dashboard-secondary" onClick={onCancel} disabled={form.isSubmitting}>Cancel</button>
                </div>
                {typeof form.status === 'string' && <p role="alert" className="dashboard-profile-error dashboard-field-error">{form.status}</p>}
            </form>
        </section>
    );
}
