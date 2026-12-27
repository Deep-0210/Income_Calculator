import { useCallback, useEffect, useRef, useState } from 'react';
import { useFormik } from 'formik';
import { useSearchParams } from 'react-router-dom';
import * as yup from 'yup';
import { toast } from 'react-toastify';
import { LuArrowDownLeft, LuArrowUpRight, LuCheck, LuPlus } from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { todayLocalDate } from '../Utils/browser';
import {
    amountPatternForCurrency,
    currencyExponent,
    DEFAULT_CURRENCY,
    formatMoney,
    normalizeCurrency,
    SUPPORTED_CURRENCIES,
    toMinorUnitString,
} from '../Utils/currency';
import BankEditor from './BankEditor';
import DashboardShell, { DashboardSessionProps } from './DashboardShell';
import DataPrint from './DataPrint';
import DatePickerField from './DatePickerField';
import { AmountEntry, AmountFormValues, Bank, MessageResponse } from './Types/Type';

const validationSchema = yup.object({
    userAmount: yup
        .string()
        .required('Amount is required')
        .test('precision', function validateAmountPrecision(value) {
            if (!value) return true;
            const selectedCurrency = normalizeCurrency((this.parent as { currency?: string }).currency);
            const pattern = amountPatternForCurrency(selectedCurrency);
            if (!pattern.test(value)) {
                const exp = currencyExponent(selectedCurrency);
                const message = exp === 0
                    ? `${selectedCurrency} amounts must be whole numbers with no decimals`
                    : `Enter a positive amount with up to ${exp} decimal places`;
                return this.createError({ message });
            }
            return true;
        })
        .test('minimum', 'Enter at least 0.01', function validateMinimum(value) {
            const selectedCurrency = normalizeCurrency((this.parent as { currency?: string }).currency);
            const min = currencyExponent(selectedCurrency) === 0 ? 1 : currencyExponent(selectedCurrency) === 3 ? 0.001 : 0.01;
            if (Number(value) < min) {
                return this.createError({ message: `Enter at least ${min}` });
            }
            return true;
        })
        .test('maximum', 'Amount cannot exceed 1,000,000,000', value => Number(value) <= 1_000_000_000),
    amountType: yup
        .string()
        .oneOf(['Debit', 'Credit'], 'Select income or expense')
        .required('Transaction type is required'),
    bankId: yup.string().matches(/^([a-f0-9]{24})?$/i, 'Select a saved bank'),
    currency: yup.string().oneOf(SUPPORTED_CURRENCIES).required(),
    description: yup.string().max(500, 'Description must contain at most 500 characters'),
    spentDate: yup
        .string()
        .required('Date is required')
        .test('calendar-date', 'Choose a valid date from 1900 through today', value => {
            const date = new Date(`${value}T00:00:00.000Z`);
            return (
                /^\d{4}-\d{2}-\d{2}$/.test(value)
                && Number.isFinite(date.getTime())
                && date.toISOString().slice(0, 10) === value
                && value >= '1900-01-01'
                && value <= todayLocalDate()
            );
        }),
});

function offsetLocalDate(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() + days);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function emptyTransactionForm(): AmountFormValues {
    return {
        userAmount: '',
        amountType: '',
        bankId: '',
        currency: DEFAULT_CURRENCY,
        description: '',
        spentDate: todayLocalDate(),
    };
}

export default function UserMainPage(props: DashboardSessionProps) {
    const [searchParams, setSearchParams] = useSearchParams();
    const requestedEdit = searchParams.get('edit');
    const [editId, setEditId] = useState<string | null>(null);
    const [refresh, setRefresh] = useState(0);
    const [banks, setBanks] = useState<Bank[]>([]);
    const [banksLoading, setBanksLoading] = useState(true);
    const [banksError, setBanksError] = useState('');
    const [banksReload, setBanksReload] = useState(0);
    const [bankEditorOpen, setBankEditorOpen] = useState(false);

    const amountInput = useRef<HTMLInputElement>(null);
    const entryForm = useRef<HTMLFormElement>(null);
    const entryHeading = useRef<HTMLHeadingElement>(null);

    const form = useFormik<AmountFormValues>({
        initialValues: emptyTransactionForm(),
        validationSchema,
        validateOnBlur: false,
        onSubmit: async (values, { resetForm, setStatus }) => {
            setStatus(undefined);
            const selectedBank = banks.find(bank => bank._id === values.bankId);
            const effectiveCurrency = selectedBank ? normalizeCurrency(selectedBank.currency) : normalizeCurrency(values.currency);
            const parsedAmount = Number(values.userAmount);
            const body = {
                amount: parsedAmount,
                ...(effectiveCurrency !== DEFAULT_CURRENCY && {
                    currency: effectiveCurrency,
                    amountMinor: toMinorUnitString(parsedAmount, effectiveCurrency),
                }),
                amountType: values.amountType,
                bankId: values.bankId || null,
                description: values.description.trim(),
                amountDate: values.spentDate,
            };

            try {
                const endpoint = editId ? `transactions/${encodeURIComponent(editId)}` : 'transactions';
                const method = editId ? 'PUT' : 'POST';
                const result = await apiRequest<MessageResponse>(endpoint, { method, body });

                toast.success(result.Message);
                // Move focus before resetting so a later blur cannot mark the fresh form as touched.
                if (entryForm.current?.contains(document.activeElement)) {
                    entryHeading.current?.focus({ preventScroll: true });
                }
                setEditId(null);
                resetForm({ values: emptyTransactionForm() });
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
            .then(result => {
                if (!controller.signal.aborted) setBanks(result);
            })
            .catch(error => {
                if (!controller.signal.aborted) setBanksError(errorMessage(error));
            })
            .finally(() => {
                if (!controller.signal.aborted) setBanksLoading(false);
            });

        return () => controller.abort();
    }, [banksReload]);

    function onBankAdded(bank: Bank) {
        setBanks(current => (
            [...current.filter(item => item._id !== bank._id), bank].sort((a, b) => a.name.localeCompare(b.name))
        ));
        void form.setFieldValue('bankId', bank._id);
        setBankEditorOpen(false);
        toast.success('Bank added.');
    }

    function onBankUpdated(updated: Bank) {
        setBanks(current => (
            current.map(item => (item._id === updated._id ? updated : item))
                .sort((a, b) => a.name.localeCompare(b.name))
        ));
        setRefresh(value => value + 1);
    }

    function onBankDeleted(deletedId: string) {
        setBanks(current => current.filter(item => item._id !== deletedId));
        if (form.values.bankId === deletedId) {
            void form.setFieldValue('bankId', '');
        }
        setRefresh(value => value + 1);
    }

    const { resetForm } = form;
    const editEntry = useCallback((entry: AmountEntry) => {
        setEditId(entry._id);
        const matchedBankId = entry.bankId
            ?? banks.find(bank => bank.name.toLowerCase() === entry.bankName?.trim().toLowerCase())?._id
            ?? '';

        const { bankId, bankName } = entry;
        if (bankId && bankName && !banks.some(bank => bank._id === bankId)) {
            setBanks(current => (
                [...current.filter(bank => bank._id !== bankId), { _id: bankId, name: bankName }]
                    .sort((a, b) => a.name.localeCompare(b.name))
            ));
        }

        const matchedBank = matchedBankId ? banks.find(bank => bank._id === matchedBankId) : undefined;
        const entryCurrency = matchedBank
            ? normalizeCurrency(matchedBank.currency)
            : normalizeCurrency(entry.currency);

        resetForm({
            values: {
                userAmount: String(entry.amount),
                amountType: entry.amountType,
                bankId: matchedBankId,
                currency: entryCurrency,
                description: entry.description ?? '',
                spentDate: entry.date,
            },
        });
        amountInput.current?.focus();
        entryForm.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, [banks, resetForm]);

    useEffect(() => {
        if (banksLoading || !requestedEdit || !/^[a-f0-9]{24}$/i.test(requestedEdit)) return;
        const controller = new AbortController();
        void apiRequest<AmountEntry>(`transactions/${requestedEdit}`, { signal: controller.signal })
            .then(entry => {
                if (!controller.signal.aborted) editEntry(entry);
            })
            .catch(error => {
                if (!controller.signal.aborted) toast.error(errorMessage(error));
            })
            .finally(() => {
                if (controller.signal.aborted) return;
                setSearchParams(current => {
                    const next = new URLSearchParams(current);
                    next.delete('edit');
                    return next;
                }, { replace: true });
            });
        return () => controller.abort();
    }, [banksLoading, requestedEdit, editEntry, setSearchParams]);

    function cancelEdit() {
        setEditId(null);
        form.resetForm({ values: emptyTransactionForm() });
    }

    const displayName = props.profile.name?.trim() || '';
    const fieldError = (field: keyof AmountFormValues) => (
        (form.submitCount > 0 || form.values[field] !== form.initialValues[field]) && form.errors[field]
    );
    const amountError = fieldError('userAmount');
    const typeError = fieldError('amountType');
    const dateError = fieldError('spentDate');
    const bankError = fieldError('bankId');
    const descriptionError = fieldError('description');

    const activeCurrency = form.values.bankId
        ? normalizeCurrency(banks.find(bank => bank._id === form.values.bankId)?.currency)
        : normalizeCurrency(form.values.currency);
    const todayDate = todayLocalDate();
    const yesterdayDate = offsetLocalDate(-1);
    const numericAmount = Number(form.values.userAmount);
    const showAmountPreview = !amountError && form.values.userAmount.trim() !== '' && Number.isFinite(numericAmount) && numericAmount > 0;

    return (
        <DashboardShell {...props}>
            <DataPrint
                profileName={displayName}
                banks={banks}
                banksLoading={banksLoading}
                refresh={refresh}
                editingId={editId}
                onEdit={editEntry}
                onDelete={id => {
                    if (id === editId) cancelEdit();
                }}
                onManageBanks={() => setBankEditorOpen(true)}
                disabled={form.isSubmitting}
            >
                <section className="dashboard-panel dashboard-entry" data-editing={editId ? 'true' : undefined} aria-labelledby="entry-heading">
                    <div className="dashboard-panel-heading dashboard-entry-heading">
                        <h2 id="entry-heading" ref={entryHeading} tabIndex={-1}>
                            {editId ? 'Edit transaction' : 'New transaction'}
                        </h2>
                        {editId && <span className="dashboard-editing-badge">Editing</span>}
                    </div>

                    {bankEditorOpen && (
                        <BankEditor
                            banks={banks}
                            onAdded={onBankAdded}
                            onUpdated={onBankUpdated}
                            onDeleted={onBankDeleted}
                            onCancel={() => setBankEditorOpen(false)}
                        />
                    )}

                    <form
                        ref={entryForm}
                        className="dashboard-form"
                        onSubmit={form.handleSubmit}
                        onChange={() => {
                            if (form.status) form.setStatus(undefined);
                        }}
                        noValidate
                        aria-busy={form.isSubmitting}
                    >
                        <fieldset
                            className="dashboard-field dashboard-field--wide"
                            aria-invalid={!!typeError}
                            aria-describedby={typeError ? 'type-error' : undefined}
                        >
                            <legend>Transaction type</legend>
                            <div className="dashboard-type-picker">
                                <label className="dashboard-type-option" data-type="income">
                                    <input
                                        type="radio"
                                        name="amountType"
                                        value="Credit"
                                        checked={form.values.amountType === 'Credit'}
                                        onChange={form.handleChange}
                                        onBlur={form.handleBlur}
                                        required
                                        disabled={form.isSubmitting}
                                    />
                                    <span><LuArrowDownLeft aria-hidden="true" /> Income</span>
                                </label>
                                <label className="dashboard-type-option" data-type="expense">
                                    <input
                                        type="radio"
                                        name="amountType"
                                        value="Debit"
                                        checked={form.values.amountType === 'Debit'}
                                        onChange={form.handleChange}
                                        onBlur={form.handleBlur}
                                        required
                                        disabled={form.isSubmitting}
                                    />
                                    <span><LuArrowUpRight aria-hidden="true" /> Expense</span>
                                </label>
                            </div>
                            {typeError && <p id="type-error" role="alert" className="dashboard-field-error">{typeError}</p>}
                        </fieldset>

                        <div className="dashboard-field">
                            <label htmlFor="userAmount">Amount</label>
                            <input
                                ref={amountInput}
                                id="userAmount"
                                type="text"
                                inputMode="decimal"
                                placeholder="0.00"
                                required
                                readOnly={form.isSubmitting}
                                className="dashboard-input dashboard-amount-input"
                                aria-invalid={!!amountError}
                                aria-describedby={amountError ? 'amount-error' : undefined}
                                {...form.getFieldProps('userAmount')}
                            />
                            {amountError ? (
                                <p id="amount-error" role="alert" className="dashboard-field-error">{amountError}</p>
                            ) : showAmountPreview && (
                                <p className="dashboard-field-hint">= {formatMoney(numericAmount, activeCurrency)}</p>
                            )}
                        </div>

                        <div className="dashboard-field">
                            <label htmlFor="transactionCurrency">Currency</label>
                            <select
                                id="transactionCurrency"
                                name="currency"
                                className="dashboard-input"
                                disabled={form.isSubmitting || Boolean(form.values.bankId)}
                                value={
                                    form.values.bankId
                                        ? normalizeCurrency(banks.find(bank => bank._id === form.values.bankId)?.currency)
                                        : form.values.currency
                                }
                                onChange={form.handleChange}
                            >
                                {SUPPORTED_CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
                            </select>
                            {form.values.bankId && (
                                <p className="dashboard-field-hint">From selected bank</p>
                            )}
                        </div>

                        <div className="dashboard-field dashboard-field--wide">
                            <div className="dashboard-field-heading">
                                <label htmlFor="spentDate">Date</label>
                                <div className="dashboard-quick-dates" role="group" aria-label="Quick date">
                                    <button
                                        type="button"
                                        className="dashboard-micro-chip"
                                        aria-pressed={form.values.spentDate === todayDate}
                                        disabled={form.isSubmitting}
                                        onClick={() => void form.setFieldValue('spentDate', todayDate)}
                                    >
                                        Today
                                    </button>
                                    <button
                                        type="button"
                                        className="dashboard-micro-chip"
                                        aria-pressed={form.values.spentDate === yesterdayDate}
                                        disabled={form.isSubmitting}
                                        onClick={() => void form.setFieldValue('spentDate', yesterdayDate)}
                                    >
                                        Yesterday
                                    </button>
                                </div>
                            </div>
                            <DatePickerField
                                id="spentDate"
                                name="spentDate"
                                minDate="1900-01-01"
                                maxDate={todayLocalDate()}
                                required
                                readOnly={form.isSubmitting}
                                ariaInvalid={!!dateError}
                                ariaDescribedBy={dateError ? 'date-error' : undefined}
                                value={form.values.spentDate}
                                onChange={date => {
                                    void form.setFieldValue('spentDate', date);
                                }}
                                onBlur={() => {
                                    void form.setFieldTouched('spentDate', true);
                                }}
                            />
                            {dateError && <p id="date-error" role="alert" className="dashboard-field-error">{dateError}</p>}
                        </div>

                        <div className="dashboard-field dashboard-field--wide">
                            <label htmlFor="bankId">Bank / account <span>(optional)</span></label>
                            <select
                                id="bankId"
                                className="dashboard-input"
                                disabled={form.isSubmitting || banksLoading}
                                aria-invalid={!!bankError}
                                aria-describedby={bankError ? 'bank-error' : undefined}
                                name="bankId"
                                value={form.values.bankId}
                                onBlur={form.handleBlur}
                                onChange={event => {
                                    const nextBankId = event.target.value;
                                    const pickedBank = banks.find(bank => bank._id === nextBankId);
                                    void form.setFieldValue('bankId', nextBankId);
                                    if (pickedBank) {
                                        void form.setFieldValue('currency', normalizeCurrency(pickedBank.currency));
                                    }
                                }}
                            >
                                <option value="">{banksLoading ? 'Loading banks...' : 'No bank selected'}</option>
                                {banks.map(bank => (
                                    <option key={bank._id} value={bank._id}>
                                        {bank.currency && bank.currency !== DEFAULT_CURRENCY ? `${bank.name} (${bank.currency})` : bank.name}
                                    </option>
                                ))}
                            </select>
                            {bankError && <p id="bank-error" role="alert" className="dashboard-field-error">{bankError}</p>}
                            {banksError && (
                                <p role="alert" className="dashboard-field-error">
                                    {banksError}{' '}
                                    <button type="button" className="underline" onClick={() => setBanksReload(value => value + 1)}>
                                        Retry
                                    </button>
                                </p>
                            )}
                        </div>

                        <div className="dashboard-field dashboard-field--wide">
                            <div className="dashboard-field-heading">
                                <label htmlFor="description">Description <span>(optional)</span></label>
                                <span className="dashboard-shortcut-hint">Ctrl+Enter to save</span>
                            </div>
                            <textarea
                                id="description"
                                rows={2}
                                maxLength={500}
                                placeholder="e.g. Groceries, salary"
                                readOnly={form.isSubmitting}
                                className="dashboard-input"
                                aria-invalid={!!descriptionError}
                                aria-describedby={descriptionError ? 'description-error' : undefined}
                                onKeyDown={event => {
                                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !form.isSubmitting) {
                                        event.preventDefault();
                                        void form.submitForm();
                                    }
                                }}
                                {...form.getFieldProps('description')}
                            />
                            {descriptionError && <p id="description-error" role="alert" className="dashboard-field-error">{descriptionError}</p>}
                        </div>

                        <div className="dashboard-form-actions">
                            {typeof form.status === 'string' && <p role="alert" className="dashboard-field-error">{form.status}</p>}
                            <button type="submit" disabled={form.isSubmitting} className="dashboard-primary">
                                {editId ? <LuCheck aria-hidden="true" /> : <LuPlus aria-hidden="true" />}
                                {form.isSubmitting ? 'Saving...' : editId ? 'Save changes' : 'Add transaction'}
                            </button>
                            {editId && (
                                <button type="button" disabled={form.isSubmitting} className="dashboard-secondary" onClick={cancelEdit}>
                                    Cancel
                                </button>
                            )}
                        </div>
                    </form>
                </section>
            </DataPrint>
        </DashboardShell>
    );
}
