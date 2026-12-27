import { ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
    LuCalendar,
    LuChevronLeft,
    LuChevronRight,
    LuCircleAlert,
    LuLandmark,
    LuLoaderCircle,
    LuPencil,
    LuReceiptText,
    LuTrash2,
    LuX,
} from 'react-icons/lu';
import { DEFAULT_CURRENCY, formatMoney, formatSignedMoney, normalizeCurrency } from '../Utils/currency';
import { apiRequest, errorMessage } from '../Service/Service';
import { DateRangePickerPopover } from './DatePickerField';
import {
    buildFilterUrlParams,
    DashboardFilters,
    defaultDashboardFilters,
    DeleteConfirmation,
    FilterPanel,
    formatDisplayDate,
    formatSummaryAmount,
    getQuickPeriodRanges,
    initialDashboardFilters,
    initialPagination,
    MONTHS,
    NUMBER_FORMAT,
    PAGE_SIZES,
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
    onManageBanks?: () => void;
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
    onManageBanks,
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
    const [customRangeOpen, setCustomRangeOpen] = useState(false);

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
    const ranges = getQuickPeriodRanges();
    const isToday = filters.mode === 'range' && filters.from === ranges.today.from && filters.to === ranges.today.to;
    const isThisWeek = filters.mode === 'range' && filters.from === ranges.thisWeek.from && filters.to === ranges.thisWeek.to;
    const isLastWeek = filters.mode === 'range' && filters.from === ranges.lastWeek.from && filters.to === ranges.lastWeek.to;
    const isPastSixMonths = filters.mode === 'range' && filters.from === ranges.pastSixMonths.from && filters.to === ranges.pastSixMonths.to;
    const isThisMonth = filters.mode === 'month' && filters.month === ranges.thisMonth.month && filters.year === ranges.thisMonth.year;
    const isLastMonth = filters.mode === 'month' && filters.month === ranges.lastMonth.month && filters.year === ranges.lastMonth.year;
    const isAllTime = filters.mode === 'all';
    const isCustomRange = filters.mode === 'range' && !isToday && !isThisWeek && !isLastWeek && !isPastSixMonths;

    const periodLabel = filters.mode === 'month'
        ? `${MONTHS[filters.month - 1].label} ${filters.year}`
        : filters.mode === 'range'
            ? (filters.from === filters.to
                ? formatDisplayDate(filters.from)
                : `${formatDisplayDate(filters.from)} – ${formatDisplayDate(filters.to)}`)
            : 'All dates';

    const activeBankName = banks.find(bank => bank._id === filters.bankId)?.name;
    const activeDetails = [
        periodLabel,
        activeBankName,
        filters.currency,
        filters.amountType === 'Credit' ? 'Income' : filters.amountType === 'Debit' ? 'Expense' : '',
        filters.search ? `Search: ${filters.search}` : '',
    ].filter(Boolean).join(' · ');

    const periodTitle = isToday
        ? 'Today'
        : isThisWeek
            ? 'This week'
            : isLastWeek
                ? 'Last week'
                : isPastSixMonths
                    ? 'Past 6 months'
                    : filters.mode === 'month'
                        ? 'Monthly'
                        : filters.mode === 'range'
                            ? 'Period'
                            : 'Filtered';

    function applyFiltersImmediately(next: DashboardFilters) {
        setCustomRangeOpen(false);
        setFilters(next);
        setPage(1);
        syncUrl(next, 1, rowsPerPage);
    }

    const activeChips: Array<{ key: string; label: string; clear: () => void }> = [];
    if (filters.mode === 'range') {
        const rangeChipLabel = isToday
            ? `Period: Today (${formatDisplayDate(filters.from)})`
            : isThisWeek
                ? `Period: This week`
                : isLastWeek
                    ? `Period: Last week`
                    : isPastSixMonths
                        ? `Period: Past 6 months`
                        : `Range: ${formatDisplayDate(filters.from)} – ${formatDisplayDate(filters.to)}`;
        activeChips.push({
            key: 'period',
            label: rangeChipLabel,
            clear: () => applyFiltersImmediately({ ...filters, mode: 'month', ...ranges.thisMonth }),
        });
    } else if (filters.mode === 'all') {
        activeChips.push({
            key: 'period',
            label: 'Period: All dates',
            clear: () => applyFiltersImmediately({ ...filters, mode: 'month', ...ranges.thisMonth }),
        });
    } else if (!isThisMonth) {
        activeChips.push({
            key: 'period',
            label: `${MONTHS[filters.month - 1].label} ${filters.year}`,
            clear: () => applyFiltersImmediately({ ...filters, ...ranges.thisMonth }),
        });
    }
    if (selectedBank) {
        activeChips.push({
            key: 'bank',
            label: `Bank: ${activeBankName ?? selectedBank}`,
            clear: () => applyFiltersImmediately({ ...filters, bankId: '' }),
        });
    }
    if (filters.currency) {
        activeChips.push({
            key: 'currency',
            label: `Currency: ${filters.currency}`,
            clear: () => applyFiltersImmediately({ ...filters, currency: '' }),
        });
    }
    if (filters.amountType) {
        activeChips.push({
            key: 'type',
            label: filters.amountType === 'Credit' ? 'Type: Income' : 'Type: Expense',
            clear: () => applyFiltersImmediately({ ...filters, amountType: '' }),
        });
    }
    if (filters.search) {
        activeChips.push({
            key: 'search',
            label: `Search: "${filters.search}"`,
            clear: () => applyFiltersImmediately({ ...filters, search: '' }),
        });
    }

    const totalCount = data?.totalCount ?? 0;
    const rangeStart = totalCount === 0 ? 0 : (page - 1) * rowsPerPage + 1;
    const rangeEnd = data ? Math.min(totalCount, (page - 1) * rowsPerPage + data.UserAllDAta.length) : 0;

    const periodBalanceVal = data ? (singleFiltered ? singleFiltered.periodNet : balance) : undefined;
    const periodIncomeVal = data ? (singleFiltered ? singleFiltered.periodCredit : credit) : undefined;
    const periodExpenseVal = data ? (singleFiltered ? singleFiltered.periodDebit : debit) : undefined;

    const overallNetVal = data ? (singleOverall ? singleOverall.net : overallBalance) : undefined;
    const overallEarnedVal = data ? (singleOverall ? singleOverall.credit : overallCredit) : undefined;
    const overallSpentVal = data ? (singleOverall ? singleOverall.debit : overallDebit) : undefined;

    return (
        <>
            <section className="dashboard-overview" aria-labelledby="dashboard-title">
                <div className="dashboard-overview-heading">
                    <div>
                        <h1 id="dashboard-title">Dashboard</h1>
                        <p className="dashboard-greeting">{profileName ? `Welcome, ${profileName}` : 'Welcome back'}</p>
                    </div>
                    <div className="dashboard-overview-actions">
                        <div className="app-daterange-anchor">
                            <div className="dashboard-quick-periods" role="group" aria-label="Quick periods">
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isToday}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'range', ...ranges.today })}
                                >
                                    Today
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isThisWeek}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'range', ...ranges.thisWeek })}
                                >
                                    This week
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isLastWeek}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'range', ...ranges.lastWeek })}
                                >
                                    Last week
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isThisMonth}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'month', ...ranges.thisMonth })}
                                >
                                    This month
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isLastMonth}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'month', ...ranges.lastMonth })}
                                >
                                    Last month
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isPastSixMonths}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'range', ...ranges.pastSixMonths })}
                                >
                                    Past 6 months
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip"
                                    aria-pressed={isAllTime}
                                    onClick={() => applyFiltersImmediately({ ...filters, mode: 'all' })}
                                >
                                    All time
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-period-chip dashboard-period-chip--custom"
                                    data-custom-range-trigger="true"
                                    aria-expanded={customRangeOpen}
                                    aria-pressed={isCustomRange || customRangeOpen}
                                    onClick={() => setCustomRangeOpen(open => !open)}
                                >
                                    <LuCalendar aria-hidden="true" />
                                    <span>Custom</span>
                                </button>
                            </div>

                            {customRangeOpen && (
                                <DateRangePickerPopover
                                    from={filters.from}
                                    to={filters.to}
                                    onApply={(nextFrom, nextTo) => applyFiltersImmediately({
                                        ...filters,
                                        mode: 'range',
                                        from: nextFrom,
                                        to: nextTo,
                                    })}
                                    onClose={() => setCustomRangeOpen(false)}
                                />
                            )}
                        </div>
                        {onManageBanks && (
                            <button
                                type="button"
                                className="dashboard-secondary dashboard-overview-bank-button"
                                disabled={banksLoading}
                                onClick={onManageBanks}
                            >
                                <LuLandmark aria-hidden="true" /> Manage banks
                            </button>
                        )}
                    </div>
                </div>

                <div className="dashboard-dual-bento">
                    <div className="dashboard-bento-card dashboard-bento-card--hero" role="group" aria-label="Financial summary" aria-busy={loading}>
                        <div className="dashboard-bento-top">
                            <span>Selected period · {periodLabel}</span>
                            <span className="dashboard-bento-badge">
                                {hasMultiFilteredCurrencies
                                    ? 'Multi-currency'
                                    : (singleFiltered?.currency ?? (hasExtraFilters ? 'Filtered' : DEFAULT_CURRENCY))}
                            </span>
                        </div>
                        {hasMultiFilteredCurrencies ? (
                            <div className="dashboard-bento-multi">
                                {filteredCurrencySummaries.map(group => (
                                    <div className="dashboard-bento-multi-row" key={group.currency}>
                                        <span className="dashboard-bento-multi-title">{periodTitle} balance ({group.currency})</span>
                                        <strong
                                            data-positive={group.periodNet > 0 ? 'true' : undefined}
                                            data-negative={group.periodNet < 0}
                                        >
                                            {formatSignedMoney(group.periodNet, group.currency)}
                                        </strong>
                                        <small>
                                            In {formatMoney(group.periodCredit, group.currency)} · Out {formatMoney(group.periodDebit, group.currency)}
                                        </small>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="dashboard-bento-body">
                                <div className="dashboard-bento-primary">
                                    <small>{periodTitle} balance</small>
                                    <strong
                                        data-positive={periodBalanceVal !== undefined && periodBalanceVal > 0 ? 'true' : undefined}
                                        data-negative={periodBalanceVal !== undefined && periodBalanceVal < 0}
                                    >
                                        {formatSummaryAmount(periodBalanceVal, singleFiltered?.currency)}
                                    </strong>
                                </div>
                                <div className="dashboard-bento-pair">
                                    <div>
                                        <small>{periodTitle} income</small>
                                        <strong className="is-income">{formatSummaryAmount(periodIncomeVal, singleFiltered?.currency)}</strong>
                                    </div>
                                    <div>
                                        <small>{periodTitle} expenses</small>
                                        <strong className="is-expense">{formatSummaryAmount(periodExpenseVal, singleFiltered?.currency)}</strong>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="dashboard-bento-card dashboard-bento-card--lifetime" role="group" aria-label="Account lifetime totals" aria-busy={loading}>
                        <div className="dashboard-bento-top">
                            <span>All-time overview · All banks</span>
                            <span className="dashboard-bento-badge">
                                {hasMultiOverallCurrencies ? 'Multi-currency' : (singleOverall?.currency ?? 'Lifetime')}
                            </span>
                        </div>
                        {hasMultiOverallCurrencies ? (
                            <div className="dashboard-bento-multi" aria-label="Account balances by currency">
                                {overallCurrencyTotals.map(group => (
                                    <div className="dashboard-bento-multi-row" key={group.currency}>
                                        <span className="dashboard-bento-multi-title">Total conclusion ({group.currency})</span>
                                        <strong
                                            data-positive={group.net > 0 ? 'true' : undefined}
                                            data-negative={group.net < 0}
                                        >
                                            {formatSignedMoney(group.net, group.currency)}
                                        </strong>
                                        <small>
                                            Earned {formatMoney(group.credit, group.currency)} · Spent {formatMoney(group.debit, group.currency)}
                                        </small>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="dashboard-bento-body">
                                <div className="dashboard-bento-primary">
                                    <small>Total conclusion</small>
                                    <strong
                                        data-positive={overallNetVal !== undefined && overallNetVal > 0 ? 'true' : undefined}
                                        data-negative={overallNetVal !== undefined && overallNetVal < 0}
                                    >
                                        {formatSummaryAmount(overallNetVal, singleOverall?.currency, true)}
                                    </strong>
                                </div>
                                <div className="dashboard-bento-pair">
                                    <div>
                                        <small>Total earned</small>
                                        <strong className="is-income">{formatSummaryAmount(overallEarnedVal, singleOverall?.currency)}</strong>
                                    </div>
                                    <div>
                                        <small>Total spent</small>
                                        <strong className="is-expense">{formatSummaryAmount(overallSpentVal, singleOverall?.currency)}</strong>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <FilterPanel
                    banks={banks}
                    initial={filters}
                    onApply={applyFiltersImmediately}
                />

                {activeChips.length > 0 && (
                    <div className="dashboard-active-chips" role="region" aria-label="Active filters">
                        {activeChips.map(chip => (
                            <button
                                key={chip.key}
                                type="button"
                                className="dashboard-active-chip"
                                onClick={chip.clear}
                                aria-label={`Remove filter ${chip.label}`}
                            >
                                <span>{chip.label}</span>
                                <LuX aria-hidden="true" />
                            </button>
                        ))}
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
                        <div className="dashboard-transactions-toolbar">
                            <div className="dashboard-type-tabs" role="group" aria-label="Quick type filter">
                                <button
                                    type="button"
                                    className="dashboard-type-tab"
                                    aria-pressed={!filters.amountType}
                                    onClick={() => applyFiltersImmediately({ ...filters, amountType: '' })}
                                >
                                    All
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-type-tab"
                                    data-kind="income"
                                    aria-pressed={filters.amountType === 'Credit'}
                                    aria-label="Income only"
                                    onClick={() => applyFiltersImmediately({ ...filters, amountType: 'Credit' })}
                                >
                                    Income
                                </button>
                                <button
                                    type="button"
                                    className="dashboard-type-tab"
                                    data-kind="expense"
                                    aria-pressed={filters.amountType === 'Debit'}
                                    aria-label="Expenses only"
                                    onClick={() => applyFiltersImmediately({ ...filters, amountType: 'Debit' })}
                                >
                                    Expenses
                                </button>
                            </div>
                        </div>
                    </div>

                    {data?.totalCount !== undefined && (
                        <p className="dashboard-transaction-count">
                            {data.totalCount > rowsPerPage
                                ? `Showing ${rangeStart}–${rangeEnd} of ${data.totalCount} transactions`
                                : `${data.totalCount} ${data.totalCount === 1 ? 'transaction' : 'transactions'}`}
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
                            <div className="dashboard-empty-actions">
                                {filters.mode === 'month' && !hasExtraFilters ? (
                                    <button
                                        type="button"
                                        className="dashboard-secondary"
                                        onClick={() => {
                                            const next: DashboardFilters = { ...filters, mode: 'all' };
                                            setFilters(next);
                                            setPage(1);
                                            syncUrl(next, 1, rowsPerPage);
                                        }}
                                    >
                                        Show all dates
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="dashboard-secondary"
                                        onClick={() => {
                                            const defaults = defaultDashboardFilters();
                                            setFilters(defaults);
                                            setPage(1);
                                            syncUrl(defaults, 1, rowsPerPage);
                                        }}
                                    >
                                        Clear filters
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {data && data.UserAllDAta.length > 0 && (
                        <>
                            <table className="dashboard-table" aria-label="Income and expense records">
                                <colgroup>
                                    <col className="dashboard-col-date" />
                                    <col />
                                    <col className="dashboard-col-bank" />
                                    <col className="dashboard-col-type" />
                                    <col className="dashboard-col-amount" />
                                    <col className="dashboard-col-actions" />
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th scope="col">Date</th>
                                        <th scope="col">Description</th>
                                        <th scope="col">Bank / account</th>
                                        <th scope="col">Type</th>
                                        <th scope="col" className="dashboard-amount-heading">Amount</th>
                                        <th scope="col">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.UserAllDAta.map(entry => {
                                        const isIncome = entry.amountType === 'Credit';
                                        const isDeleting = deleting === entry._id;
                                        const description = entry.description?.trim();
                                        const entryCurrency = normalizeCurrency(entry.currency);
                                        const showExplicitCurrency = hasMultiOverallCurrencies || entryCurrency !== DEFAULT_CURRENCY;

                                        return (
                                            <tr key={entry._id} data-editing={editingId === entry._id}>
                                                <td className="dashboard-transaction-date">
                                                    <time dateTime={entry.date}>{formatDisplayDate(entry.date)}</time>
                                                </td>
                                                <td className="dashboard-transaction-description">
                                                    <span className="dashboard-description-label" aria-hidden="true">Description</span>
                                                    {description || <span className="dashboard-description-empty">No description</span>}
                                                </td>
                                                <td className="dashboard-transaction-bank">
                                                    {entry.bankName?.trim()
                                                        ? <span className="dashboard-bank-pill">{entry.bankName.trim()}</span>
                                                        : <span>—</span>}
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
                                                            className="dashboard-row-edit-button"
                                                            title="Edit transaction"
                                                            onClick={() => onEdit(entry)}
                                                        >
                                                            <LuPencil aria-hidden="true" /> Edit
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
