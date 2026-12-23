import { useEffect, useRef, useState } from 'react';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { LuArrowDownLeft, LuArrowUpRight, LuCheck, LuLogOut, LuPlus } from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { AmountEntry, AmountFormValues, Bank, MessageResponse, UserProfile } from './Types/Type';
import DataPrint from './DataPrint';
import BankEditor from './BankEditor';
import ProfileEditor from './ProfileEditor';
import ThemeToggle from '../Theme';
import './Dashboard.css';

const validationSchema = yup.object({
    userAmount: yup.string().required('Amount is required').matches(/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/, 'Enter a positive amount with up to two decimal places')
        .test('minimum', 'Enter at least 0.01', value => Number(value) >= 0.01)
        .test('maximum', 'Amount cannot exceed 1,000,000,000', value => Number(value) <= 1_000_000_000),
    amountType: yup.string().oneOf(['Debit', 'Credit'], 'Select income or expense').required('Transaction type is required'),
    bankId: yup.string().matches(/^([a-f0-9]{24})?$/i, 'Select a saved bank'),
    description: yup.string().max(500, 'Description must contain at most 500 characters'),
    spentDate: yup.string().required('Date is required').test('calendar-date', 'Choose a valid date from 1900 through today', value => {
        const date = new Date(`${value}T00:00:00.000Z`);
        return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= localDate();
    }),
});

function localDate() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function newTransaction(): AmountFormValues {
    return { userAmount: '', amountType: '', bankId: '', description: '', spentDate: localDate() };
}

interface UserMainPageProps {
    profile: UserProfile;
    onProfileChange: (profile: UserProfile) => void;
    onLogout: () => void;
}

export default function UserMainPage({ profile, onProfileChange, onLogout }: UserMainPageProps) {
    const [editId, setEditId] = useState<string | null>(null);
    const [refresh, setRefresh] = useState(0);
    const [loggingOut, setLoggingOut] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [banks, setBanks] = useState<Bank[]>([]);
    const [banksLoading, setBanksLoading] = useState(true);
    const [banksError, setBanksError] = useState('');
    const [banksReload, setBanksReload] = useState(0);
    const [bankEditorOpen, setBankEditorOpen] = useState(false);
    const amountInput = useRef<HTMLInputElement>(null);
    const entryForm = useRef<HTMLFormElement>(null);
    const entryHeading = useRef<HTMLHeadingElement>(null);
    const form = useFormik<AmountFormValues>({
        initialValues: newTransaction(),
        validationSchema,
        validateOnBlur: false,
        onSubmit: async (values, { resetForm, setStatus }) => {
            setStatus(undefined);
            const body = {
                amount: Number(values.userAmount),
                amountType: values.amountType,
                bankId: values.bankId || null,
                description: values.description.trim(),
                amountDate: values.spentDate,
            };
            try {
                const result = editId
                    ? await apiRequest<MessageResponse>(`transactions/${encodeURIComponent(editId)}`, { method: 'PUT', body })
                    : await apiRequest<MessageResponse>('transactions', { method: 'POST', body });
                toast.success(result.Message);
                // Move focus before resetting so a later blur cannot mark the fresh form as touched.
                if (entryForm.current?.contains(document.activeElement)) entryHeading.current?.focus({ preventScroll: true });
                setEditId(null);
                resetForm({ values: newTransaction() });
                setRefresh(value => value + 1);
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    useEffect(() => {
        const controller = new AbortController();
        setBanksLoading(true);
        setBanksError('');
        apiRequest<Bank[]>('banks', { signal: controller.signal })
            .then(result => { if (!controller.signal.aborted) setBanks(result); })
            .catch(error => { if (!controller.signal.aborted) setBanksError(errorMessage(error)); })
            .finally(() => { if (!controller.signal.aborted) setBanksLoading(false); });
        return () => controller.abort();
    }, [banksReload]);

    function onBankAdded(bank: Bank) {
        setBanks(current => [...current.filter(item => item._id !== bank._id), bank].sort((a, b) => a.name.localeCompare(b.name)));
        void form.setFieldValue('bankId', bank._id);
        setBankEditorOpen(false);
        toast.success('Bank added.');
    }

    function editEntry(entry: AmountEntry) {
        setEditId(entry._id);
        const selectedBank = entry.bankId ?? banks.find(bank => bank.name.toLowerCase() === entry.bankName?.trim().toLowerCase())?._id ?? '';
        const { bankId, bankName } = entry;
        if (bankId && bankName && !banks.some(bank => bank._id === bankId)) {
            setBanks(current => [...current.filter(bank => bank._id !== bankId), { _id: bankId, name: bankName }].sort((a, b) => a.name.localeCompare(b.name)));
        }
        form.resetForm({ values: { userAmount: String(entry.amount), amountType: entry.amountType, bankId: selectedBank, description: entry.description ?? '', spentDate: entry.date } });
        amountInput.current?.focus();
    }

    function cancelEdit() {
        setEditId(null);
        form.resetForm({ values: newTransaction() });
    }

    async function logout() {
        setLoggingOut(true);
        try {
            await apiRequest<MessageResponse>('auth/session', { method: 'DELETE' });
            onLogout();
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setLoggingOut(false);
        }
    }

    const displayName = profile.name?.trim() || '';
    const initials = displayName ? displayName.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() : profile.email.charAt(0).toUpperCase();
    const fieldError = (field: keyof AmountFormValues) => (form.submitCount > 0 || form.values[field] !== form.initialValues[field]) && form.errors[field];
    const amountError = fieldError('userAmount');
    const typeError = fieldError('amountType');
    const dateError = fieldError('spentDate');
    const bankError = fieldError('bankId');
    const descriptionError = fieldError('description');

    return (
        <div className="dashboard-page">
            <header className="dashboard-header">
                <div className="dashboard-header-inner">
                    <div className="dashboard-brand">
                        <img src="/logo192.png" alt="" width={40} height={40} />
                        <span>Income Calculator</span>
                    </div>
                    <div className="dashboard-header-actions">
                        <button type="button" className="dashboard-profile-button" aria-label="Edit profile" aria-expanded={profileOpen} aria-controls={profileOpen ? 'profile-editor' : undefined} onClick={() => setProfileOpen(open => !open)}>
                            <span className="dashboard-avatar" aria-hidden="true">{initials}</span>
                            <span className="dashboard-profile-identity"><strong>{displayName || 'Add your name'}</strong><span>{profile.email}</span></span>
                        </button>
                        <ThemeToggle />
                        <button type="button" disabled={loggingOut} className="dashboard-sign-out" onClick={logout} aria-label={loggingOut ? 'Signing out' : 'Sign out'}>
                            <LuLogOut aria-hidden="true" /> <span>{loggingOut ? 'Signing out...' : 'Sign out'}</span>
                        </button>
                    </div>
                </div>
            </header>
            <main className="dashboard-content">
                {profileOpen && <ProfileEditor profile={profile} onSaved={updated => { onProfileChange(updated); setProfileOpen(false); }} onCancel={() => setProfileOpen(false)} />}
                <DataPrint profileName={displayName} banks={banks} refresh={refresh} onEdit={editEntry} onDelete={id => { if (id === editId) cancelEdit(); }} disabled={form.isSubmitting}>
                    <section className="dashboard-panel dashboard-entry" aria-labelledby="entry-heading">
                        <div className="dashboard-panel-heading">
                            <h2 id="entry-heading" ref={entryHeading} tabIndex={-1}>{editId ? 'Edit transaction' : 'New transaction'}</h2>
                        </div>
                        {bankEditorOpen && <BankEditor onAdded={onBankAdded} onCancel={() => setBankEditorOpen(false)} />}
                        <form ref={entryForm} className="dashboard-form" onSubmit={form.handleSubmit} onChange={() => { if (form.status) form.setStatus(undefined); }} noValidate aria-busy={form.isSubmitting}>
                            <fieldset className="dashboard-field dashboard-field--wide" aria-invalid={!!typeError} aria-describedby={typeError ? 'type-error' : undefined}>
                                <legend>Transaction type</legend>
                                <div className="dashboard-type-picker">
                                    <label className="dashboard-type-option" data-type="income">
                                        <input type="radio" name="amountType" value="Credit" checked={form.values.amountType === 'Credit'} onChange={form.handleChange} onBlur={form.handleBlur} required disabled={form.isSubmitting} />
                                        <span><LuArrowDownLeft aria-hidden="true" /> Income</span>
                                    </label>
                                    <label className="dashboard-type-option" data-type="expense">
                                        <input type="radio" name="amountType" value="Debit" checked={form.values.amountType === 'Debit'} onChange={form.handleChange} onBlur={form.handleBlur} required disabled={form.isSubmitting} />
                                        <span><LuArrowUpRight aria-hidden="true" /> Expense</span>
                                    </label>
                                </div>
                                {typeError && <p id="type-error" role="alert" className="dashboard-field-error">{typeError}</p>}
                            </fieldset>
                            <div className="dashboard-field">
                                <label htmlFor="userAmount">Amount</label>
                                <input ref={amountInput} id="userAmount" type="text" inputMode="decimal" placeholder="0.00" required readOnly={form.isSubmitting} className="dashboard-input dashboard-amount-input" aria-invalid={!!amountError} aria-describedby={amountError ? 'amount-error' : undefined} {...form.getFieldProps('userAmount')} />
                                {amountError && <p id="amount-error" role="alert" className="dashboard-field-error">{amountError}</p>}
                            </div>
                            <div className="dashboard-field">
                                <label htmlFor="spentDate">Date</label>
                                <input id="spentDate" type="date" min="1900-01-01" max={localDate()} required readOnly={form.isSubmitting} className="dashboard-input" aria-invalid={!!dateError} aria-describedby={dateError ? 'date-error' : undefined} {...form.getFieldProps('spentDate')} />
                                {dateError && <p id="date-error" role="alert" className="dashboard-field-error">{dateError}</p>}
                            </div>
                            <div className="dashboard-field dashboard-field--wide">
                                <div className="dashboard-field-heading">
                                    <label htmlFor="bankId">Bank / account <span>(optional)</span></label>
                                    <button type="button" className="dashboard-text-action" aria-expanded={bankEditorOpen} aria-controls={bankEditorOpen ? 'bank-editor' : undefined} disabled={form.isSubmitting || banksLoading} onClick={() => setBankEditorOpen(open => !open)}><LuPlus aria-hidden="true" /> Add bank</button>
                                </div>
                                <select id="bankId" className="dashboard-input" disabled={form.isSubmitting || banksLoading} aria-invalid={!!bankError} aria-describedby={bankError ? 'bank-error' : undefined} {...form.getFieldProps('bankId')}>
                                    <option value="">{banksLoading ? 'Loading banks...' : 'No bank selected'}</option>
                                    {banks.map(bank => <option key={bank._id} value={bank._id}>{bank.name}</option>)}
                                </select>
                                {bankError && <p id="bank-error" role="alert" className="dashboard-field-error">{bankError}</p>}
                                {banksError && <p role="alert" className="dashboard-field-error">{banksError} <button type="button" className="underline" onClick={() => setBanksReload(value => value + 1)}>Retry</button></p>}
                            </div>
                            <div className="dashboard-field dashboard-field--wide">
                                <label htmlFor="description">Description <span>(optional)</span></label>
                                <textarea id="description" rows={2} maxLength={500} placeholder="e.g. Groceries, salary" readOnly={form.isSubmitting} className="dashboard-input" aria-invalid={!!descriptionError} aria-describedby={descriptionError ? 'description-error' : undefined} {...form.getFieldProps('description')} />
                                {descriptionError && <p id="description-error" role="alert" className="dashboard-field-error">{descriptionError}</p>}
                            </div>
                            <div className="dashboard-form-actions">
                                {typeof form.status === 'string' && <p role="alert" className="dashboard-field-error">{form.status}</p>}
                                <button type="submit" disabled={form.isSubmitting} className="dashboard-primary">
                                    {editId ? <LuCheck aria-hidden="true" /> : <LuPlus aria-hidden="true" />}
                                    {form.isSubmitting ? 'Saving...' : editId ? 'Save changes' : 'Add transaction'}
                                </button>
                                {editId && <button type="button" disabled={form.isSubmitting} className="dashboard-secondary" onClick={cancelEdit}>Cancel</button>}
                            </div>
                        </form>
                    </section>
                </DataPrint>
            </main>
        </div>
    );
}
