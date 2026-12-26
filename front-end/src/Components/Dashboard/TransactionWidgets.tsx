import { FormEvent, useEffect, useRef, useState } from 'react';
import { LuArrowDownLeft, LuArrowUpRight, LuTrash2, LuWallet } from 'react-icons/lu';
import { AmountEntry, Bank } from '../Types/Type';

export type PeriodMode = 'month' | 'range' | 'all';

export interface DashboardFilters {
    mode: PeriodMode;
    month: number;
    year: number;
    from: string;
    to: string;
    bankId: string;
    amountType: string;
    search: string;
}

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
export const MONTHS = Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    label: monthFormat.format(new Date(Date.UTC(2026, index, 1))),
}));

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 11 }, (_, index) => CURRENT_YEAR - index);

export const NUMBER_FORMAT = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
});

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
});

export function formatDisplayDate(value: string): string {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) ? DATE_FORMAT.format(date) : value;
}

export function defaultDashboardFilters(): DashboardFilters {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    return {
        mode: 'month',
        month,
        year,
        from: `${prefix}-01`,
        to: `${prefix}-${String(now.getDate()).padStart(2, '0')}`,
        bankId: '',
        amountType: '',
        search: '',
    };
}

export function initialDashboardFilters(search: URLSearchParams): DashboardFilters {
    const defaults = defaultDashboardFilters();
    const bankId = search.get('bankId') ?? '';
    const from = search.get('from') ?? '';
    const to = search.get('to') ?? '';

    const isCalendarDate = (value: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };

    return {
        ...defaults,
        bankId: /^[a-f0-9]{24}$/i.test(bankId) ? bankId.toLowerCase() : '',
        ...(isCalendarDate(from) && isCalendarDate(to) && from <= to && { from, to, mode: 'range' as const }),
    };
}

export function FilterPanel({
    banks,
    initial,
    onApply,
}: {
    banks: Bank[];
    initial: DashboardFilters;
    onApply: (filters: DashboardFilters) => void;
}) {
    const [draft, setDraft] = useState<DashboardFilters>(initial);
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
        const defaults = defaultDashboardFilters();
        setDraft(defaults);
        setError('');
        onApply(defaults);
    }

    return (
        <form className="dashboard-filter-panel" aria-label="Transaction filters" onSubmit={apply} noValidate>
            <div className="dashboard-field">
                <label htmlFor="filter-period">Period</label>
                <select
                    id="filter-period"
                    className="dashboard-input"
                    value={draft.mode}
                    onChange={event => {
                        setDraft(current => ({ ...current, mode: event.target.value as PeriodMode }));
                        setError('');
                    }}
                >
                    <option value="month">Monthly</option>
                    <option value="range">Custom range</option>
                    <option value="all">All dates</option>
                </select>
            </div>

            {draft.mode === 'month' && (
                <>
                    <div className="dashboard-field">
                        <label htmlFor="month">Month</label>
                        <select
                            id="month"
                            className="dashboard-input"
                            value={draft.month}
                            onChange={event => setDraft(current => ({ ...current, month: Number(event.target.value) }))}
                        >
                            {MONTHS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                    </div>
                    <div className="dashboard-field">
                        <label htmlFor="year">Year</label>
                        <select
                            id="year"
                            className="dashboard-input"
                            value={draft.year}
                            onChange={event => setDraft(current => ({ ...current, year: Number(event.target.value) }))}
                        >
                            {YEARS.map(year => <option key={year} value={year}>{year}</option>)}
                        </select>
                    </div>
                </>
            )}

            {draft.mode === 'range' && (
                <>
                    <div className="dashboard-field">
                        <label htmlFor="filter-from">From date</label>
                        <input
                            id="filter-from"
                            className="dashboard-input"
                            type="date"
                            min="1900-01-01"
                            max="9999-12-31"
                            required
                            value={draft.from}
                            onChange={event => setDraft(current => ({ ...current, from: event.target.value }))}
                        />
                    </div>
                    <div className="dashboard-field">
                        <label htmlFor="filter-to">To date</label>
                        <input
                            id="filter-to"
                            className="dashboard-input"
                            type="date"
                            min="1900-01-01"
                            max="9999-12-31"
                            required
                            value={draft.to}
                            onChange={event => setDraft(current => ({ ...current, to: event.target.value }))}
                        />
                    </div>
                </>
            )}

            <div className="dashboard-field">
                <label htmlFor="filter-bank">Bank</label>
                <select
                    id="filter-bank"
                    className="dashboard-input"
                    value={draft.bankId}
                    onChange={event => setDraft(current => ({ ...current, bankId: event.target.value }))}
                >
                    <option value="">All banks</option>
                    {banks.map(bank => <option key={bank._id} value={bank._id}>{bank.name}</option>)}
                </select>
            </div>

            <div className="dashboard-field">
                <label htmlFor="filter-type">Type</label>
                <select
                    id="filter-type"
                    className="dashboard-input"
                    value={draft.amountType}
                    onChange={event => setDraft(current => ({ ...current, amountType: event.target.value }))}
                >
                    <option value="">All types</option>
                    <option value="Credit">Income</option>
                    <option value="Debit">Expense</option>
                </select>
            </div>

            <div className="dashboard-field dashboard-filter-search">
                <label htmlFor="filter-description">Search description</label>
                <input
                    id="filter-description"
                    className="dashboard-input"
                    type="search"
                    maxLength={100}
                    placeholder="Search transactions"
                    value={draft.search}
                    onChange={event => setDraft(current => ({ ...current, search: event.target.value }))}
                />
            </div>

            <div className="dashboard-filter-actions">
                <button type="submit" className="dashboard-primary">Apply</button>
                <button type="button" className="dashboard-secondary" onClick={reset}>Reset</button>
            </div>

            {error && <p className="dashboard-field-error dashboard-filter-error" role="alert">{error}</p>}
        </form>
    );
}

export function SummaryCard({
    kind,
    label,
    totalLabel,
    caption,
    signed,
    value,
    total,
}: {
    kind: 'balance' | 'income' | 'expense';
    label: string;
    totalLabel?: string;
    caption?: string;
    signed?: boolean;
    value?: number;
    total?: number;
}) {
    const Icon = kind === 'balance' ? LuWallet : kind === 'income' ? LuArrowDownLeft : LuArrowUpRight;
    const isPositive = value !== undefined && value > 0;
    const isNegative = value !== undefined && value < 0;

    let formattedValue = '—';
    if (value !== undefined) {
        if (signed) {
            formattedValue = isPositive
                ? `+${NUMBER_FORMAT.format(value)}`
                : isNegative
                    ? `−${NUMBER_FORMAT.format(Math.abs(value))}`
                    : NUMBER_FORMAT.format(0);
        } else {
            formattedValue = NUMBER_FORMAT.format(value);
        }
    }

    return (
        <div className={`dashboard-metric dashboard-metric--${kind}`}>
            <div className="dashboard-metric-heading">
                <span>{label}</span>
                <span className="dashboard-metric-icon"><Icon aria-hidden="true" /></span>
            </div>
            <strong
                className="dashboard-metric-value"
                data-positive={signed && isPositive ? 'true' : undefined}
                data-negative={isNegative}
            >
                {formattedValue}
            </strong>
            {totalLabel && (
                <div className="dashboard-metric-total">
                    <span>{totalLabel}</span>
                    <span>{total === undefined ? '—' : NUMBER_FORMAT.format(total)}</span>
                </div>
            )}
            {!totalLabel && caption && (
                <div className="dashboard-metric-total">
                    <span>{caption}</span>
                </div>
            )}
        </div>
    );
}

export function DeleteConfirmation({
    entry,
    onCancel,
    onConfirm,
    disabled,
}: {
    entry: AmountEntry;
    onCancel: () => void;
    onConfirm: () => void;
    disabled: boolean;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const isIncome = entry.amountType === 'Credit';

    useEffect(() => {
        const element = dialog.current;
        if (!element) return;
        element.showModal();
        return () => {
            if (element.open) element.close();
        };
    }, []);

    function cancel() {
        dialog.current?.close();
        onCancel();
    }

    return (
        <dialog
            ref={dialog}
            className="dashboard-delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-transaction-title"
            aria-describedby="delete-transaction-description delete-transaction-details"
            onCancel={event => {
                event.preventDefault();
                cancel();
            }}
        >
            <div className="dashboard-delete-icon"><LuTrash2 aria-hidden="true" /></div>
            <h2 id="delete-transaction-title">Delete transaction?</h2>
            <p id="delete-transaction-description">This transaction will be permanently deleted.</p>
            <div id="delete-transaction-details" className="dashboard-delete-details">
                <div>
                    <strong>{entry.description?.trim() || (isIncome ? 'Income' : 'Expense')}</strong>
                    <span>{formatDisplayDate(entry.date)}{entry.bankName?.trim() && ` · ${entry.bankName.trim()}`}</span>
                </div>
                <strong className="dashboard-transaction-amount" data-type={isIncome ? 'income' : 'expense'}>
                    {isIncome ? '+' : '−'}{NUMBER_FORMAT.format(entry.amount)}
                </strong>
            </div>
            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={cancel}>Cancel</button>
                <button
                    type="button"
                    className="dashboard-primary dashboard-danger"
                    disabled={disabled}
                    onClick={() => {
                        dialog.current?.close();
                        onConfirm();
                    }}
                >
                    Delete transaction
                </button>
            </div>
        </dialog>
    );
}
