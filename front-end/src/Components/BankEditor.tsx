import { FormEvent, useEffect, useRef, useState } from 'react';
import { useFormik } from 'formik';
import * as yup from 'yup';
import { LuCheck, LuPencil, LuPlus, LuTrash2, LuX } from 'react-icons/lu';
import { toast } from 'react-toastify';
import { apiRequest, errorMessage } from '../Service/Service';
import { CurrencyCode, DEFAULT_CURRENCY, isSupportedCurrency, normalizeCurrency, SUPPORTED_CURRENCIES } from '../Utils/currency';
import { Bank, MessageResponse } from './Types/Type';

const bankNameSchema = yup
    .string()
    .trim()
    .max(100, 'Use 100 characters or fewer')
    .matches(/^[^\x00-\x1f\x7f]*$/, 'Enter a valid bank name')
    .required('Bank name is required');

interface BankEditorProps {
    banks: Bank[];
    onAdded: (bank: Bank) => void;
    onUpdated: (bank: Bank) => void;
    onDeleted: (bankId: string) => void;
    onCancel: () => void;
}

export default function BankEditor({ banks, onAdded, onUpdated, onDeleted, onCancel }: BankEditorProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editName, setEditName] = useState('');
    const [editCurrency, setEditCurrency] = useState<CurrencyCode>(DEFAULT_CURRENCY);
    const [editError, setEditError] = useState('');
    const [savingEdit, setSavingEdit] = useState(false);

    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [deleteError, setDeleteError] = useState('');
    const [deleting, setDeleting] = useState(false);

    useEffect(() => {
        const element = dialogRef.current;
        if (!element) return;
        element.showModal();
        return () => {
            if (element.open) element.close();
        };
    }, []);

    const addForm = useFormik({
        initialValues: { name: '', currency: DEFAULT_CURRENCY as CurrencyCode },
        validateOnBlur: false,
        validationSchema: yup.object({
            name: bankNameSchema,
            currency: yup.string().oneOf(SUPPORTED_CURRENCIES).required(),
        }),
        onSubmit: async (values, { setStatus }) => {
            setStatus(undefined);
            try {
                const body = values.currency === DEFAULT_CURRENCY
                    ? { name: values.name.trim() }
                    : { name: values.name.trim(), currency: values.currency };
                const bank = await apiRequest<Bank>('banks', {
                    method: 'POST',
                    body,
                });
                onAdded(bank);
            } catch (error) {
                setStatus(errorMessage(error));
            }
        },
    });

    const addNameError = addForm.submitCount > 0 && addForm.errors.name;
    const busy = addForm.isSubmitting || savingEdit || deleting;

    function close() {
        if (busy) return;
        dialogRef.current?.close();
        onCancel();
    }

    function startEdit(bank: Bank) {
        setDeletingId(null);
        setDeleteError('');
        setEditingId(bank._id);
        setEditName(bank.name);
        setEditCurrency(normalizeCurrency(bank.currency));
        setEditError('');
    }

    async function submitEdit(event: FormEvent, bankId: string) {
        event.preventDefault();
        if (busy) return;

        let validName: string;
        try {
            validName = await bankNameSchema.validate(editName);
        } catch (error) {
            setEditError(error instanceof Error ? error.message : 'Enter a valid bank name');
            return;
        }

        setSavingEdit(true);
        setEditError('');
        try {
            const currentBank = banks.find(bank => bank._id === bankId);
            const currentCurrency = normalizeCurrency(currentBank?.currency);
            const body = editCurrency === currentCurrency
                ? { name: validName }
                : { name: validName, currency: editCurrency };
            const updated = await apiRequest<Bank>(`banks/${encodeURIComponent(bankId)}`, {
                method: 'PUT',
                body,
            });
            onUpdated(updated);
            setEditingId(null);
            toast.success('Bank updated.');
        } catch (error) {
            setEditError(errorMessage(error));
        } finally {
            setSavingEdit(false);
        }
    }

    function startDelete(bank: Bank) {
        setEditingId(null);
        setEditError('');
        setDeletingId(bank._id);
        setDeleteError('');
    }

    async function confirmDelete(bankId: string) {
        if (busy) return;
        setDeleting(true);
        setDeleteError('');
        try {
            const result = await apiRequest<MessageResponse>(`banks/${encodeURIComponent(bankId)}`, {
                method: 'DELETE',
            });
            onDeleted(bankId);
            setDeletingId(null);
            toast.success(result.Message);
        } catch (error) {
            setDeleteError(errorMessage(error));
        } finally {
            setDeleting(false);
        }
    }

    return (
        <dialog
            ref={dialogRef}
            className="dashboard-delete-dialog dashboard-bank-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bank-modal-heading"
            onCancel={event => {
                event.preventDefault();
                close();
            }}
        >
            <div className="dashboard-bank-modal-header">
                <h2 id="bank-modal-heading">Manage banks</h2>
                <button
                    type="button"
                    className="dashboard-bank-close"
                    aria-label="Close"
                    disabled={busy}
                    onClick={close}
                >
                    <LuX aria-hidden="true" />
                </button>
            </div>

            <form
                id="bank-editor"
                className="dashboard-bank-editor"
                onSubmit={addForm.handleSubmit}
                onChange={() => {
                    if (addForm.status) addForm.setStatus(undefined);
                }}
                noValidate
                aria-busy={addForm.isSubmitting}
            >
                <div className="dashboard-field">
                    <label htmlFor="new-bank-name">Bank name</label>
                    <div className="dashboard-bank-add-row">
                        <input
                            id="new-bank-name"
                            type="text"
                            maxLength={100}
                            placeholder="e.g. SBI or HDFC"
                            required
                            autoFocus
                            readOnly={busy}
                            className="dashboard-input"
                            aria-invalid={!!addNameError}
                            aria-describedby={addNameError ? 'new-bank-error' : undefined}
                            {...addForm.getFieldProps('name')}
                        />
                        <select
                            id="new-bank-currency"
                            aria-label="Bank currency"
                            disabled={busy}
                            className="dashboard-input dashboard-bank-currency-select"
                            value={addForm.values.currency}
                            onChange={event => {
                                if (isSupportedCurrency(event.target.value)) {
                                    void addForm.setFieldValue('currency', event.target.value);
                                }
                            }}
                        >
                            {SUPPORTED_CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
                        </select>
                        <button className="dashboard-primary" type="submit" disabled={busy}>
                            <LuPlus aria-hidden="true" />
                            {addForm.isSubmitting ? 'Adding...' : 'Save bank'}
                        </button>
                    </div>
                    {addNameError && (
                        <p id="new-bank-error" role="alert" className="dashboard-field-error">
                            {addNameError}
                        </p>
                    )}
                </div>
                {typeof addForm.status === 'string' && (
                    <p role="alert" className="dashboard-field-error">{addForm.status}</p>
                )}
            </form>

            <div className="dashboard-bank-section">
                <h3>Saved banks ({banks.length})</h3>
                {banks.length === 0 ? (
                    <p className="dashboard-bank-empty">No banks added yet.</p>
                ) : (
                    <ul className="dashboard-bank-list" aria-label="Saved banks">
                        {banks.map(bank => (
                            <li key={bank._id} className="dashboard-bank-item">
                                {editingId === bank._id ? (
                                    <form
                                        className="dashboard-bank-inline-edit"
                                        onSubmit={event => void submitEdit(event, bank._id)}
                                        noValidate
                                    >
                                        <div className="dashboard-bank-inline-row">
                                            <input
                                                type="text"
                                                aria-label="Edit bank name"
                                                maxLength={100}
                                                autoFocus
                                                readOnly={busy}
                                                className="dashboard-input"
                                                value={editName}
                                                aria-invalid={!!editError}
                                                onChange={event => {
                                                    setEditName(event.target.value);
                                                    setEditError('');
                                                }}
                                            />
                                            <select
                                                aria-label="Edit bank currency"
                                                disabled={busy}
                                                className="dashboard-input dashboard-bank-currency-select"
                                                value={editCurrency}
                                                onChange={event => {
                                                    if (isSupportedCurrency(event.target.value)) {
                                                        setEditCurrency(event.target.value);
                                                        setEditError('');
                                                    }
                                                }}
                                            >
                                                {SUPPORTED_CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
                                            </select>
                                            <button type="submit" className="dashboard-primary" disabled={busy}>
                                                <LuCheck aria-hidden="true" />
                                                {savingEdit ? 'Saving...' : 'Save'}
                                            </button>
                                            <button
                                                type="button"
                                                className="dashboard-secondary"
                                                disabled={busy}
                                                onClick={() => {
                                                    setEditingId(null);
                                                    setEditError('');
                                                }}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                        {editError && <p role="alert" className="dashboard-field-error">{editError}</p>}
                                    </form>
                                ) : deletingId === bank._id ? (
                                    <div className="dashboard-bank-inline-delete" role="region" aria-label={`Confirm deleting ${bank.name}`}>
                                        <p>
                                            Delete <strong>{bank.name}</strong>? Existing transactions will be kept without a bank.
                                        </p>
                                        {deleteError && <p role="alert" className="dashboard-field-error">{deleteError}</p>}
                                        <div className="dashboard-bank-inline-actions">
                                            <button
                                                type="button"
                                                className="dashboard-secondary"
                                                disabled={busy}
                                                onClick={() => {
                                                    setDeletingId(null);
                                                    setDeleteError('');
                                                }}
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="button"
                                                className="dashboard-primary dashboard-danger"
                                                aria-label={`Confirm delete ${bank.name}`}
                                                disabled={busy}
                                                onClick={() => void confirmDelete(bank._id)}
                                            >
                                                {deleting ? 'Deleting...' : 'Delete'}
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="dashboard-bank-row">
                                        <span className="dashboard-bank-name">
                                            {bank.name}
                                            {bank.currency && bank.currency !== DEFAULT_CURRENCY && (
                                                <small className="dashboard-bank-currency-tag">{bank.currency}</small>
                                            )}
                                        </span>
                                        <div className="dashboard-row-actions">
                                            <button
                                                type="button"
                                                aria-label={`Edit ${bank.name}`}
                                                title="Rename bank"
                                                disabled={busy}
                                                onClick={() => startEdit(bank)}
                                            >
                                                <LuPencil aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                aria-label={`Delete ${bank.name}`}
                                                title="Delete bank"
                                                className="dashboard-delete"
                                                disabled={busy}
                                                onClick={() => startDelete(bank)}
                                            >
                                                <LuTrash2 aria-hidden="true" />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" disabled={busy} onClick={close}>
                    Close
                </button>
            </div>
        </dialog>
    );
}
