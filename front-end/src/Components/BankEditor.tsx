import { useFormik } from 'formik';
import * as yup from 'yup';
import { apiRequest, errorMessage } from '../Service/Service';
import { Bank } from './Types/Type';

export default function BankEditor({ onAdded, onCancel }: { onAdded: (bank: Bank) => void; onCancel: () => void }) {
    const form = useFormik({
        initialValues: { name: '' },
        validateOnBlur: false,
        validationSchema: yup.object({ name: yup.string().trim().max(100, 'Use 100 characters or fewer').matches(/^[^\x00-\x1f\x7f]*$/, 'Enter a valid bank name').required('Bank name is required') }),
        onSubmit: async (values, { setStatus }) => {
            setStatus(undefined);
            try {
                const bank = await apiRequest<Bank>('banks', { method: 'POST', body: { name: values.name.trim() } });
                onAdded(bank);
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });
    const nameError = form.submitCount > 0 && form.errors.name;

    return (
        <form id="bank-editor" className="dashboard-bank-editor" onSubmit={form.handleSubmit} onChange={() => { if (form.status) form.setStatus(undefined); }} noValidate aria-busy={form.isSubmitting}>
            <div className="dashboard-field">
                <label htmlFor="new-bank-name">Bank name</label>
                <input id="new-bank-name" type="text" maxLength={100} placeholder="e.g. SBI or HDFC" required autoFocus readOnly={form.isSubmitting} className="dashboard-input" aria-invalid={!!nameError} aria-describedby={nameError ? 'new-bank-error' : undefined} {...form.getFieldProps('name')} />
                {nameError && <p id="new-bank-error" role="alert" className="dashboard-field-error">{nameError}</p>}
            </div>
            {typeof form.status === 'string' && <p role="alert" className="dashboard-field-error">{form.status}</p>}
            <div className="dashboard-bank-actions">
                <button className="dashboard-primary" type="submit" disabled={form.isSubmitting}>{form.isSubmitting ? 'Adding...' : 'Save bank'}</button>
                <button className="dashboard-secondary" type="button" disabled={form.isSubmitting} onClick={onCancel}>Cancel</button>
            </div>
        </form>
    );
}
