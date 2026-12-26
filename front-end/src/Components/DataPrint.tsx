import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { Link, useSearchParams } from 'react-router-dom';
import { LuArrowDownLeft, LuArrowUpRight, LuChevronLeft, LuChevronRight, LuCircleAlert, LuFileUp, LuLoaderCircle, LuPencil, LuReceiptText, LuTrash2, LuWallet } from 'react-icons/lu';
import { apiRequest, errorMessage } from '../Service/Service';
import { AmountEntry, AmountResponse, Bank, MessageResponse } from './Types/Type';

interface DataPrintProps {
    profileName: string;
    banks: Bank[];
    banksLoading: boolean;
    refresh: number;
    onEdit: (entry: AmountEntry) => void;
    onDelete: (id: string) => void;
    disabled: boolean;
    children: ReactNode;
}

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
const months = Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: monthFormat.format(new Date(Date.UTC(2026, index, 1))) }));
const currentYear = new Date().getFullYear();
const years = Array.from({ length: 11 }, (_, index) => currentYear - index);
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

type PeriodMode = 'month' | 'range' | 'all';

interface Filters {
    mode: PeriodMode;
    month: number;
    year: number;
    from: string;
    to: string;
    bankId: string;
    amountType: string;
    search: string;
}

function defaultFilters(): Filters {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    return { mode: 'month', month, year, from: `${prefix}-01`, to: `${prefix}-${String(now.getDate()).padStart(2, '0')}`, bankId: '', amountType: '', search: '' };
}

function initialFilters(search: URLSearchParams): Filters {
    const defaults = defaultFilters();
    const bankId = search.get('bankId') ?? '';
    const from = search.get('from') ?? '';
    const to = search.get('to') ?? '';
    const calendarDate = (value: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    return {
        ...defaults,
        bankId: /^[a-f0-9]{24}$/i.test(bankId) ? bankId.toLowerCase() : '',
        ...(calendarDate(from) && calendarDate(to) && from <= to && { from, to, mode: 'range' }),
    };
}

function FilterPanel({ banks, initial, onApply }: { banks: Bank[]; initial: Filters; onApply: (filters: Filters) => void }) {
    const [draft, setDraft] = useState<Filters>(initial);
    const [error, setError] = useState('');

    function apply(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (draft.mode === 'range' && (!event.currentTarget.checkValidity() || !draft.from || !draft.to || draft.from > draft.to)) {
            setError('Choose a valid start and end date.');
            return;
        }
        setError('');
        onApply({ ...draft, search: draft.search.trim() });
    }

    function reset() {
        const initial = defaultFilters();
        setDraft(initial);
        setError('');
        onApply(initial);
    }

    return (
        <form className="dashboard-filter-panel" aria-label="Transaction filters" onSubmit={apply} noValidate>
            <div className="dashboard-field">
                <label htmlFor="filter-period">Period</label>
                <select id="filter-period" className="dashboard-input" value={draft.mode} onChange={event => { setDraft(current => ({ ...current, mode: event.target.value as PeriodMode })); setError(''); }}>
                    <option value="month">Monthly</option><option value="range">Custom range</option><option value="all">All dates</option>
                </select>
            </div>
            {draft.mode === 'month' && <>
                <div className="dashboard-field">
                    <label htmlFor="month">Month</label>
                    <select id="month" className="dashboard-input" value={draft.month} onChange={event => setDraft(current => ({ ...current, month: Number(event.target.value) }))}>
                        {months.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                </div>
                <div className="dashboard-field">
                    <label htmlFor="year">Year</label>
                    <select id="year" className="dashboard-input" value={draft.year} onChange={event => setDraft(current => ({ ...current, year: Number(event.target.value) }))}>
                        {years.map(year => <option key={year} value={year}>{year}</option>)}
                    </select>
                </div>
            </>}
            {draft.mode === 'range' && <>
                <div className="dashboard-field">
                    <label htmlFor="filter-from">From date</label>
                    <input id="filter-from" className="dashboard-input" type="date" min="1900-01-01" max="9999-12-31" required value={draft.from} onChange={event => setDraft(current => ({ ...current, from: event.target.value }))} />
                </div>
                <div className="dashboard-field">
                    <label htmlFor="filter-to">To date</label>
                    <input id="filter-to" className="dashboard-input" type="date" min="1900-01-01" max="9999-12-31" required value={draft.to} onChange={event => setDraft(current => ({ ...current, to: event.target.value }))} />
                </div>
            </>}
            <div className="dashboard-field">
                <label htmlFor="filter-bank">Bank</label>
                <select id="filter-bank" className="dashboard-input" value={draft.bankId} onChange={event => setDraft(current => ({ ...current, bankId: event.target.value }))}>
                    <option value="">All banks</option>
                    {banks.map(bank => <option key={bank._id} value={bank._id}>{bank.name}</option>)}
                </select>
            </div>
            <div className="dashboard-field">
                <label htmlFor="filter-type">Type</label>
                <select id="filter-type" className="dashboard-input" value={draft.amountType} onChange={event => setDraft(current => ({ ...current, amountType: event.target.value }))}>
                    <option value="">All types</option><option value="Credit">Income</option><option value="Debit">Expense</option>
                </select>
            </div>
            <div className="dashboard-field dashboard-filter-search">
                <label htmlFor="filter-description">Search description</label>
                <input id="filter-description" className="dashboard-input" type="search" maxLength={100} placeholder="Search transactions" value={draft.search} onChange={event => setDraft(current => ({ ...current, search: event.target.value }))} />
            </div>
            <div className="dashboard-filter-actions">
                <button type="submit" className="dashboard-primary">Apply</button>
                <button type="button" className="dashboard-secondary" onClick={reset}>Reset</button>
            </div>
            {error && <p className="dashboard-field-error dashboard-filter-error" role="alert">{error}</p>}
        </form>
    );
}

function formatDate(value: string) {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) ? dateFormat.format(date) : value;
}

function SummaryCard({ kind, label, totalLabel, value, total }: { kind: 'balance' | 'income' | 'expense'; label: string; totalLabel?: string; value?: number; total?: number }) {
    const Icon = kind === 'balance' ? LuWallet : kind === 'income' ? LuArrowDownLeft : LuArrowUpRight;
    return (
        <div className={`dashboard-metric dashboard-metric--${kind}`}>
            <div className="dashboard-metric-heading">
                <span>{label}</span>
                <span className="dashboard-metric-icon"><Icon aria-hidden="true" /></span>
            </div>
            <strong className="dashboard-metric-value" data-negative={value !== undefined && value < 0}>{value === undefined ? '—' : numberFormat.format(value)}</strong>
            {totalLabel && <div className="dashboard-metric-total">
                <span>{totalLabel}</span>
                <span>{total === undefined ? '—' : numberFormat.format(total)}</span>
            </div>}
        </div>
    );
}

function DeleteConfirmation({ entry, onCancel, onConfirm, disabled }: { entry: AmountEntry; onCancel: () => void; onConfirm: () => void; disabled: boolean }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const income = entry.amountType === 'Credit';

    useEffect(() => {
        const element = dialog.current;
        if (!element) return;
        element.showModal();
        return () => { if (element.open) element.close(); };
    }, []);

    function cancel() {
        dialog.current?.close();
        onCancel();
    }

    return (
        <dialog ref={dialog} className="dashboard-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-transaction-title" aria-describedby="delete-transaction-description delete-transaction-details" onCancel={event => { event.preventDefault(); cancel(); }}>
            <div className="dashboard-delete-icon"><LuTrash2 aria-hidden="true" /></div>
            <h2 id="delete-transaction-title">Delete transaction?</h2>
            <p id="delete-transaction-description">This transaction will be permanently deleted.</p>
            <div id="delete-transaction-details" className="dashboard-delete-details">
                <div>
                    <strong>{entry.description?.trim() || (income ? 'Income' : 'Expense')}</strong>
                    <span>{formatDate(entry.date)}{entry.bankName?.trim() && ` · ${entry.bankName.trim()}`}</span>
                </div>
                <strong className="dashboard-transaction-amount" data-type={income ? 'income' : 'expense'}>{income ? '+' : '−'}{numberFormat.format(entry.amount)}</strong>
            </div>
            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={cancel}>Cancel</button>
                <button type="button" className="dashboard-primary dashboard-danger" disabled={disabled} onClick={() => { dialog.current?.close(); onConfirm(); }}>Delete transaction</button>
            </div>
        </dialog>
    );
}

export default function DataPrint({ profileName, banks, banksLoading, refresh, onEdit, onDelete, disabled, children }: DataPrintProps) {
    const [search] = useSearchParams();
    const [initial] = useState(() => initialFilters(search));
    const [filters, setFilters] = useState(initial);
    const [page, setPage] = useState(1);
    const [rowsPerPage, setRowsPerPage] = useState(10);
    const [reload, setReload] = useState(0);
    const [data, setData] = useState<AmountResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [failure, setFailure] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
    const [pendingDelete, setPendingDelete] = useState<AmountEntry | null>(null);
    const selectedBank = banks.some(bank => bank._id === filters.bankId) ? filters.bankId : '';
    const checkingBank = Boolean(filters.bankId && banksLoading);

    useEffect(() => {
        if (checkingBank) return;
        const controller = new AbortController();
        setLoading(true);
        setFailure('');
        setData(null);
        const query = new URLSearchParams({ page: String(page), limit: String(rowsPerPage) });
        if (filters.mode === 'month') {
            query.set('month', String(filters.month));
            query.set('year', String(filters.year));
        } else if (filters.mode === 'range') {
            query.set('from', filters.from);
            query.set('to', filters.to);
        } else query.set('period', 'all');
        if (selectedBank) query.set('bankId', selectedBank);
        if (filters.amountType) query.set('amountType', filters.amountType);
        if (filters.search) query.set('search', filters.search);
        apiRequest<AmountResponse>(`transactions?${query.toString()}`, { signal: controller.signal })
            .then(result => {
                if (controller.signal.aborted) return;
                const lastPage = Math.max(1, result.length);
                if (page > lastPage) setPage(lastPage);
                else setData(result);
            })
            .catch(error => { if (!controller.signal.aborted) setFailure(errorMessage(error)); })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [page, rowsPerPage, filters, selectedBank, checkingBank, refresh, reload]);

    async function deleteEntry(id: string) {
        setDeleting(id);
        try {
            const result = await apiRequest<MessageResponse>(`transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
            toast.success(result.Message);
            onDelete(id);
            setReload(value => value + 1);
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setDeleting(null);
        }
    }

    const debit = data?.DebitData[0]?.totalDebitAmount ?? 0;
    const credit = data?.CreditData[0]?.totalCreditAmount ?? 0;
    const totalDebit = data?.userTotalDebit[0]?.totalDebitAmount ?? 0;
    const totalCredit = data?.userTotalCredit[0]?.totalCreditAmount ?? 0;
    const balance = Math.round((credit - debit) * 100) / 100;
    const totalBalance = Math.round((totalCredit - totalDebit) * 100) / 100;
    const busy = disabled || deleting !== null || loading;
    const hasExtraFilters = Boolean(selectedBank || filters.amountType || filters.search);
    const periodLabel = filters.mode === 'month' ? `${months[filters.month - 1].label} ${filters.year}`
        : filters.mode === 'range' ? `${formatDate(filters.from)} – ${formatDate(filters.to)}` : 'All dates';
    const activeBank = banks.find(bank => bank._id === filters.bankId)?.name;
    const activeDetails = [periodLabel, activeBank, filters.amountType === 'Credit' ? 'Income' : filters.amountType === 'Debit' ? 'Expense' : '', filters.search ? `Search: ${filters.search}` : ''].filter(Boolean).join(' · ');
    const periodTitle = filters.mode === 'month' ? 'Monthly' : filters.mode === 'range' ? 'Period' : 'Total';

    return (
        <>
            <section className="dashboard-overview" aria-labelledby="dashboard-title">
                <div className="dashboard-overview-heading">
                    <div>
                        <h1 id="dashboard-title">Dashboard</h1>
                        <p className="dashboard-greeting">{profileName ? `Welcome, ${profileName}` : 'Welcome back'}</p>
                    </div>
                </div>
                <FilterPanel banks={banks} initial={initial} onApply={next => { setFilters(next); setPage(1); }} />
                <div className="dashboard-metrics" role="group" aria-label="Financial summary" aria-busy={loading}>
                    <SummaryCard kind="balance" label={`${periodTitle} balance`} totalLabel={filters.mode === 'all' ? undefined : hasExtraFilters ? 'All-time (filtered)' : 'All-time balance'} value={data ? balance : undefined} total={data ? totalBalance : undefined} />
                    <SummaryCard kind="income" label={`${periodTitle} income`} totalLabel={filters.mode === 'all' ? undefined : hasExtraFilters ? 'All-time (filtered)' : 'All-time income'} value={data ? credit : undefined} total={data ? totalCredit : undefined} />
                    <SummaryCard kind="expense" label={`${periodTitle} expenses`} totalLabel={filters.mode === 'all' ? undefined : hasExtraFilters ? 'All-time (filtered)' : 'All-time expenses'} value={data ? debit : undefined} total={data ? totalDebit : undefined} />
                </div>
            </section>
            <div className="dashboard-workspace">
                {children}
                <section className="dashboard-panel dashboard-transactions" aria-labelledby="transactions-heading" aria-busy={loading}>
                    <div className="dashboard-panel-heading dashboard-transactions-heading">
                        <div>
                            <h2 id="transactions-heading">Transactions</h2>
                            <p>{activeDetails}</p>
                        </div>
                        <Link className="dashboard-secondary" to="/dashboard/import"><LuFileUp aria-hidden="true" /> Import statement</Link>
                    </div>
                    {data?.totalCount !== undefined && <p className="dashboard-transaction-count">{data.totalCount} {data.totalCount === 1 ? 'transaction' : 'transactions'}</p>}
                    {loading && <div className="dashboard-table-state" role="status"><LuLoaderCircle className="dashboard-spinner" aria-hidden="true" /><p>Loading records...</p></div>}
                    {failure && <div className="dashboard-table-state dashboard-table-error" role="alert"><LuCircleAlert aria-hidden="true" /><p>{failure}</p><button type="button" className="dashboard-secondary" onClick={() => setReload(value => value + 1)}>Retry</button></div>}
                    {data && data.UserAllDAta.length === 0 && <div className="dashboard-table-state"><span className="dashboard-empty-icon"><LuReceiptText aria-hidden="true" /></span><p className="dashboard-empty-title">{filters.mode === 'month' && !hasExtraFilters ? 'No records for this month.' : 'No transactions match these filters.'}</p><p>Add a transaction or adjust your filters.</p></div>}
                    {data && data.UserAllDAta.length > 0 && <>
                        <table className="dashboard-table" aria-label="Income and expense records">
                            <colgroup><col className="dashboard-col-transaction" /><col className="dashboard-col-bank" /><col className="dashboard-col-type" /><col className="dashboard-col-amount" /><col className="dashboard-col-actions" /></colgroup>
                            <thead>
                                <tr><th scope="col">Transaction</th><th scope="col">Bank / account</th><th scope="col">Type</th><th scope="col">Amount</th><th scope="col">Actions</th></tr>
                            </thead>
                            <tbody>
                                {data.UserAllDAta.map(entry => {
                                    const income = entry.amountType === 'Credit';
                                    return (
                                        <tr key={entry._id}>
                                            <td className="dashboard-transaction-description">
                                                <div className="dashboard-transaction-info">
                                                    <span className="dashboard-transaction-icon" data-type={income ? 'income' : 'expense'}>{income ? <LuArrowDownLeft aria-hidden="true" /> : <LuArrowUpRight aria-hidden="true" />}</span>
                                                    <div><strong>{entry.description?.trim() || (income ? 'Income' : 'Expense')}</strong><time dateTime={entry.date}>{formatDate(entry.date)}</time></div>
                                                </div>
                                            </td>
                                            <td className="dashboard-transaction-bank"><span>{entry.bankName?.trim() || '—'}</span></td>
                                            <td className="dashboard-transaction-kind"><span className="dashboard-type-badge" data-type={income ? 'income' : 'expense'}>{income ? 'Income' : 'Expense'}</span></td>
                                            <td className="dashboard-transaction-amount" data-type={income ? 'income' : 'expense'}>{income ? '+' : '−'}{numberFormat.format(entry.amount)}</td>
                                            <td className="dashboard-transaction-controls">
                                                <div className="dashboard-row-actions">
                                                    <button type="button" disabled={busy} aria-label="Edit" title="Edit transaction" onClick={() => onEdit(entry)}><LuPencil aria-hidden="true" /></button>
                                                    <button type="button" disabled={busy} aria-label={deleting === entry._id ? 'Deleting transaction' : 'Delete'} title="Delete transaction" className="dashboard-delete" onClick={() => setPendingDelete(entry)}>
                                                        {deleting === entry._id ? <LuLoaderCircle className="dashboard-spinner" aria-hidden="true" /> : <LuTrash2 aria-hidden="true" />}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        <div className="dashboard-pagination">
                            <div className="dashboard-page-size">
                                <label htmlFor="rowPerPage">Rows per page</label>
                                <select id="rowPerPage" value={rowsPerPage} className="dashboard-input" onChange={event => { setRowsPerPage(Number(event.target.value)); setPage(1); }}>
                                    {[10, 20, 30, 40, 50].map(value => <option value={value} key={value}>{value}</option>)}
                                </select>
                            </div>
                            <div className="dashboard-page-controls">
                                <button type="button" aria-label="Previous page" title="Previous page" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}><LuChevronLeft aria-hidden="true" /></button>
                                <span>Page {page} of {data.length}</span>
                                <button type="button" aria-label="Next page" title="Next page" disabled={busy || page >= data.length} onClick={() => setPage(value => value + 1)}><LuChevronRight aria-hidden="true" /></button>
                            </div>
                        </div>
                    </>}
                </section>
            </div>
            {pendingDelete && <DeleteConfirmation entry={pendingDelete} disabled={busy} onCancel={() => setPendingDelete(null)} onConfirm={() => { setPendingDelete(null); void deleteEntry(pendingDelete._id); }} />}
        </>
    );
}
