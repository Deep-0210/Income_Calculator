import { ReactNode, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
    LuArrowDownLeft,
    LuArrowUpRight,
    LuChevronLeft,
    LuChevronRight,
    LuCircleAlert,
    LuFileUp,
    LuLoaderCircle,
    LuPencil,
    LuReceiptText,
    LuTrash2,
} from 'react-icons/lu';
import { DEFAULT_CURRENCY, formatMoney, formatSignedMoney, normalizeCurrency } from '../Utils/currency';
import { apiRequest, errorMessage } from '../Service/Service';
import {
    buildFilterUrlParams,
    DashboardFilters,
    DeleteConfirmation,
    FilterPanel,
    formatDisplayDate,
    initialDashboardFilters,
    initialPagination,
    MONTHS,
    NUMBER_FORMAT,
    PAGE_SIZES,
    SummaryCard,
} from './Dashboard/TransactionWidgets';
import { AmountEntry, AmountResponse, Bank, MessageResponse } from './Types/Type';

interface DataPrintProps {
    profileName: string;
    banks: Bank[];
    banksLoading: boolean;
    refresh: number;
    editingId?: string | null;
    onEdit: (entry: AmountEntry) => void;
    onDelete: (id: string) => void;
    disabled: boolean;
    children: ReactNode;
}

function buildTransactionQuery(
    filters: DashboardFilters,
    selectedBank: string,
    page: number,
    limit: number,
): string {
    const query = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (filters.mode === 'month') {
        query.set('month', String(filters.month));
        query.set('year', String(filters.year));
    } else if (filters.mode === 'range') {
        query.set('from', filters.from);
        query.set('to', filters.to);
    } else {
        query.set('period', 'all');
    }

    if (selectedBank) query.set('bankId', selectedBank);
    if (filters.currency) query.set('currency', filters.currency);
    if (filters.amountType) query.set('amountType', filters.amountType);
    if (filters.search) query.set('search', filters.search);
    return query.toString();
}

export default function DataPrint({
    profileName,
    banks,
    banksLoading,
    refresh,
    editingId,
    onEdit,
    onDelete,
    disabled,
    children,
}: DataPrintProps) {
    const [searchParams, setSearchParams] = useSearchParams();
    const [initial] = useState(() => initialDashboardFilters(searchParams));
    const [initialPaging] = useState(() => initialPagination(searchParams));
    const [filters, setFilters] = useState(initial);
    const [page, setPage] = useState(initialPaging.page);
    const [rowsPerPage, setRowsPerPage] = useState(initialPaging.rowsPerPage);
    const [reload, setReload] = useState(0);
    const [data, setData] = useState<AmountResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [failure, setFailure] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
    const [pendingDelete, setPendingDelete] = useState<AmountEntry | null>(null);

    const selectedBank = banks.some(bank => bank._id === filters.bankId) ? filters.bankId : '';
    const waitingForBankList = Boolean(filters.bankId && banksLoading);

    function syncUrl(nextFilters: DashboardFilters, nextPage: number, nextRowsPerPage: number) {
        setSearchParams(buildFilterUrlParams(nextFilters, nextPage, nextRowsPerPage), { replace: true });
    }

    useEffect(() => {
        if (waitingForBankList) return;

        const controller = new AbortController();
        setLoading(true);
        setFailure('');
        setData(null);

        const query = buildTransactionQuery(filters, selectedBank, page, rowsPerPage);
        apiRequest<AmountResponse>(`transactions?${query}`, { signal: controller.signal })
            .then(result => {
                if (controller.signal.aborted) return;
                const lastPage = Math.max(1, result.length);
                if (page > lastPage) {
                    setPage(lastPage);
                    syncUrl(filters, lastPage, rowsPerPage);
                } else {
                    setData(result);
                }
            })
            .catch(error => {
                if (!controller.signal.aborted) setFailure(errorMessage(error));
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [page, rowsPerPage, filters, selectedBank, waitingForBankList, refresh, reload]);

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
    const overallDebit = data?.overallTotalDebit ?? data?.userTotalDebit[0]?.totalDebitAmount ?? 0;
    const overallCredit = data?.overallTotalCredit ?? data?.userTotalCredit[0]?.totalCreditAmount ?? 0;
    const overallBalance = Math.round((overallCredit - overallDebit) * 100) / 100;
    const balance = Math.round((credit - debit) * 100) / 100;

    const filteredCurrencySummaries = data?.currencySummaries ?? [];
    const overallCurrencyTotals = data?.overallCurrencyTotals ?? [];
    const hasMultiFilteredCurrencies = filteredCurrencySummaries.length > 1;
    const hasMultiOverallCurrencies = overallCurrencyTotals.length > 1;
    const singleFiltered = filteredCurrencySummaries.length === 1 ? filteredCurrencySummaries[0] : undefined;
    const singleOverall = overallCurrencyTotals.length === 1 ? overallCurrencyTotals[0] : undefined;

    const busy = disabled || deleting !== null || loading;
    const hasExtraFilters = Boolean(selectedBank || filters.currency || filters.amountType || filters.search);
    const periodLabel = filters.mode === 'month'
        ? `${MONTHS[filters.month - 1].label} ${filters.year}`
        : filters.mode === 'range'
            ? `${formatDisplayDate(filters.from)} – ${formatDisplayDate(filters.to)}`
            : 'All dates';

    const activeBankName = banks.find(bank => bank._id === filters.bankId)?.name;
    const activeDetails = [
        periodLabel,
        activeBankName,
        filters.currency,
        filters.amountType === 'Credit' ? 'Income' : filters.amountType === 'Debit' ? 'Expense' : '',
        filters.search ? `Search: ${filters.search}` : '',
    ].filter(Boolean).join(' · ');

    const periodTitle = filters.mode === 'month' ? 'Monthly' : filters.mode === 'range' ? 'Period' : 'Filtered';
    const periodCaption = [
        periodLabel,
        singleFiltered ? singleFiltered.currency : '',
        hasExtraFilters ? 'filtered' : '',
    ].filter(Boolean).join(' · ');

    return (
        <>
            <section className="dashboard-overview" aria-labelledby="dashboard-title">
                <div className="dashboard-overview-heading">
                    <div>
                        <h1 id="dashboard-title">Dashboard</h1>
                        <p className="dashboard-greeting">{profileName ? `Welcome, ${profileName}` : 'Welcome back'}</p>
                    </div>
                </div>

                <FilterPanel
                    banks={banks}
                    initial={initial}
                    onApply={next => {
                        setFilters(next);
                        setPage(1);
                        syncUrl(next, 1, rowsPerPage);
                    }}
                />

                {hasMultiFilteredCurrencies ? (
                    <div className="dashboard-currency-groups" role="group" aria-label="Financial summary" aria-busy={loading}>
                        {filteredCurrencySummaries.map(group => (
                            <div className="dashboard-currency-section" key={group.currency}>
                                <h2 className="dashboard-currency-heading">{periodTitle} summary · {group.currency}</h2>
                                <div className="dashboard-metrics">
                                    <SummaryCard
                                        kind="balance"
                                        label={`${periodTitle} balance (${group.currency})`}
                                        caption={`${periodLabel} · ${group.currency}`}
                                        value={group.periodNet}
                                    />
                                    <SummaryCard
                                        kind="income"
                                        label={`${periodTitle} income (${group.currency})`}
                                        caption={`${periodLabel} · ${group.currency}`}
                                        value={group.periodCredit}
                                    />
                                    <SummaryCard
                                        kind="expense"
                                        label={`${periodTitle} expenses (${group.currency})`}
                                        caption={`${periodLabel} · ${group.currency}`}
                                        value={group.periodDebit}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="dashboard-metrics" role="group" aria-label="Financial summary" aria-busy={loading}>
                        <SummaryCard
                            kind="balance"
                            label={`${periodTitle} balance`}
                            caption={periodCaption}
                            currency={singleFiltered?.currency}
                            value={data ? (singleFiltered ? singleFiltered.periodNet : balance) : undefined}
                        />
                        <SummaryCard
                            kind="income"
                            label={`${periodTitle} income`}
                            caption={periodCaption}
                            currency={singleFiltered?.currency}
                            value={data ? (singleFiltered ? singleFiltered.periodCredit : credit) : undefined}
                        />
                        <SummaryCard
                            kind="expense"
                            label={`${periodTitle} expenses`}
                            caption={periodCaption}
                            currency={singleFiltered?.currency}
                            value={data ? (singleFiltered ? singleFiltered.periodDebit : debit) : undefined}
                        />
                    </div>
                )}

                {hasMultiOverallCurrencies ? (
                    <div className="dashboard-currency-groups" role="group" aria-label="Account lifetime totals" aria-busy={loading}>
                        <div className="dashboard-currency-balances" aria-label="Account balances by currency">
                            {overallCurrencyTotals.map(group => (
                                <div className="dashboard-metric dashboard-metric--balance" key={group.currency}>
                                    <div className="dashboard-metric-heading">
                                        <span>Total conclusion ({group.currency})</span>
                                    </div>
                                    <strong
                                        className="dashboard-metric-value"
                                        data-positive={group.net > 0 ? 'true' : undefined}
                                        data-negative={group.net < 0}
                                    >
                                        {formatSignedMoney(group.net, group.currency)}
                                    </strong>
                                    <div className="dashboard-metric-total">
                                        <span>
                                            Earned {formatMoney(group.credit, group.currency)} · Spent {formatMoney(group.debit, group.currency)}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="dashboard-account-totals" role="group" aria-label="Account lifetime totals" aria-busy={loading}>
                        <SummaryCard
                            kind="income"
                            label="Total earned"
                            caption={singleOverall && singleOverall.currency !== DEFAULT_CURRENCY ? `All banks · ${singleOverall.currency}` : 'All banks · all dates'}
                            currency={singleOverall?.currency}
                            value={data ? (singleOverall ? singleOverall.credit : overallCredit) : undefined}
                        />
                        <SummaryCard
                            kind="expense"
                            label="Total spent"
                            caption={singleOverall && singleOverall.currency !== DEFAULT_CURRENCY ? `All banks · ${singleOverall.currency}` : 'All banks · all dates'}
                            currency={singleOverall?.currency}
                            value={data ? (singleOverall ? singleOverall.debit : overallDebit) : undefined}
                        />
                        <SummaryCard
                            kind="balance"
                            label="Total conclusion"
                            caption={singleOverall && singleOverall.currency !== DEFAULT_CURRENCY ? `Earned − spent · ${singleOverall.currency}` : 'Earned − spent · all dates'}
                            signed
                            currency={singleOverall?.currency}
                            value={data ? (singleOverall ? singleOverall.net : overallBalance) : undefined}
                        />
                    </div>
                )}
            </section>

            <div className="dashboard-workspace">
                {children}
                <section className="dashboard-panel dashboard-transactions" aria-labelledby="transactions-heading" aria-busy={loading}>
                    <div className="dashboard-panel-heading dashboard-transactions-heading">
                        <div>
                            <h2 id="transactions-heading">Transactions</h2>
                            <p>{activeDetails}</p>
                        </div>
                        <Link className="dashboard-secondary" to="/dashboard/import">
                            <LuFileUp aria-hidden="true" /> Import statement
                        </Link>
                    </div>

                    {data?.totalCount !== undefined && (
                        <p className="dashboard-transaction-count">
                            {data.totalCount} {data.totalCount === 1 ? 'transaction' : 'transactions'}
                        </p>
                    )}

                    {loading && (
                        <div className="dashboard-table-state" role="status">
                            <LuLoaderCircle className="dashboard-spinner" aria-hidden="true" />
                            <p>Loading records...</p>
                        </div>
                    )}

                    {failure && (
                        <div className="dashboard-table-state dashboard-table-error" role="alert">
                            <LuCircleAlert aria-hidden="true" />
                            <p>{failure}</p>
                            <button type="button" className="dashboard-secondary" onClick={() => setReload(value => value + 1)}>
                                Retry
                            </button>
                        </div>
                    )}

                    {data && data.UserAllDAta.length === 0 && (
                        <div className="dashboard-table-state">
                            <span className="dashboard-empty-icon"><LuReceiptText aria-hidden="true" /></span>
                            <p className="dashboard-empty-title">
                                {filters.mode === 'month' && !hasExtraFilters
                                    ? 'No records for this month.'
                                    : 'No transactions match these filters.'}
                            </p>
                            <p>Add a transaction or adjust your filters.</p>
                        </div>
                    )}

                    {data && data.UserAllDAta.length > 0 && (
                        <>
                            <table className="dashboard-table" aria-label="Income and expense records">
                                <colgroup>
                                    <col className="dashboard-col-transaction" />
                                    <col className="dashboard-col-bank" />
                                    <col className="dashboard-col-type" />
                                    <col className="dashboard-col-amount" />
                                    <col className="dashboard-col-actions" />
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th scope="col">Transaction</th>
                                        <th scope="col">Bank / account</th>
                                        <th scope="col">Type</th>
                                        <th scope="col">Amount</th>
                                        <th scope="col">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.UserAllDAta.map(entry => {
                                        const isIncome = entry.amountType === 'Credit';
                                        const isDeleting = deleting === entry._id;
                                        const entryCurrency = normalizeCurrency(entry.currency);
                                        const showExplicitCurrency = hasMultiOverallCurrencies || entryCurrency !== DEFAULT_CURRENCY;

                                        return (
                                            <tr key={entry._id} data-editing={editingId === entry._id}>
                                                <td className="dashboard-transaction-description">
                                                    <div className="dashboard-transaction-info">
                                                        <span className="dashboard-transaction-icon" data-type={isIncome ? 'income' : 'expense'}>
                                                            {isIncome ? <LuArrowDownLeft aria-hidden="true" /> : <LuArrowUpRight aria-hidden="true" />}
                                                        </span>
                                                        <div>
                                                            <strong>{entry.description?.trim() || (isIncome ? 'Income' : 'Expense')}</strong>
                                                            <time dateTime={entry.date}>{formatDisplayDate(entry.date)}</time>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="dashboard-transaction-bank">
                                                    <span>{entry.bankName?.trim() || '—'}</span>
                                                </td>
                                                <td className="dashboard-transaction-kind">
                                                    <span className="dashboard-type-badge" data-type={isIncome ? 'income' : 'expense'}>
                                                        {isIncome ? 'Income' : 'Expense'}
                                                    </span>
                                                </td>
                                                <td className="dashboard-transaction-amount" data-type={isIncome ? 'income' : 'expense'}>
                                                    {showExplicitCurrency
                                                        ? `${isIncome ? '+' : '−'}${formatMoney(entry.amount, entryCurrency)}`
                                                        : `${isIncome ? '+' : '−'}${NUMBER_FORMAT.format(entry.amount)}`}
                                                </td>
                                                <td className="dashboard-transaction-controls">
                                                    <div className="dashboard-row-actions">
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            aria-label="Edit"
                                                            title="Edit transaction"
                                                            onClick={() => onEdit(entry)}
                                                        >
                                                            <LuPencil aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            aria-label={isDeleting ? 'Deleting transaction' : 'Delete'}
                                                            title="Delete transaction"
                                                            className="dashboard-delete"
                                                            onClick={() => setPendingDelete(entry)}
                                                        >
                                                            {isDeleting
                                                                ? <LuLoaderCircle className="dashboard-spinner" aria-hidden="true" />
                                                                : <LuTrash2 aria-hidden="true" />}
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
                                    <select
                                        id="rowPerPage"
                                        value={rowsPerPage}
                                        className="dashboard-input"
                                        onChange={event => {
                                            const nextLimit = Number(event.target.value);
                                            setRowsPerPage(nextLimit);
                                            setPage(1);
                                            syncUrl(filters, 1, nextLimit);
                                        }}
                                    >
                                        {PAGE_SIZES.map(value => <option value={value} key={value}>{value}</option>)}
                                    </select>
                                </div>
                                <div className="dashboard-page-controls">
                                    <button
                                        type="button"
                                        aria-label="Previous page"
                                        title="Previous page"
                                        disabled={busy || page === 1}
                                        onClick={() => {
                                            const nextPage = page - 1;
                                            setPage(nextPage);
                                            syncUrl(filters, nextPage, rowsPerPage);
                                        }}
                                    >
                                        <LuChevronLeft aria-hidden="true" />
                                    </button>
                                    <span>Page {page} of {data.length}</span>
                                    <button
                                        type="button"
                                        aria-label="Next page"
                                        title="Next page"
                                        disabled={busy || page >= data.length}
                                        onClick={() => {
                                            const nextPage = page + 1;
                                            setPage(nextPage);
                                            syncUrl(filters, nextPage, rowsPerPage);
                                        }}
                                    >
                                        <LuChevronRight aria-hidden="true" />
                                    </button>
                                </div>
                            </div>
                        </>
                    )}
                </section>
            </div>

            {pendingDelete && (
                <DeleteConfirmation
                    entry={pendingDelete}
                    disabled={busy}
                    onCancel={() => setPendingDelete(null)}
                    onConfirm={() => {
                        setPendingDelete(null);
                        void deleteEntry(pendingDelete._id);
                    }}
                />
            )}
        </>
    );
}
