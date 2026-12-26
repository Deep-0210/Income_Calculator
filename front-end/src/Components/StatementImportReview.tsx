import { useEffect, useMemo, useRef, useState } from 'react';
import { LuCheck, LuCircleAlert, LuSearch } from 'react-icons/lu';
import { CurrencyCode, currencyExponent, fromMinorUnits, toMinorUnits } from '../Utils/currency';
import { errorMessage } from '../Service/Service';
import { maxRows, previewRows } from '../Service/StatementImport';
import { reconcileReviewedRows, rowPage } from '../Service/StatementReview';
import {
    ConfirmImportDialog,
    DuplicateReviewDialog,
    formatInr,
    RowEditorDialog,
} from './StatementImport/ImportRowDialogs';
import { ConfirmedRow, ImportEnvelope, ParsedStatement, PreviewRow, StatementRow } from './Types/StatementImport';

const STATUS_LABELS = {
    ready: 'Ready',
    possible_duplicate: 'Possible duplicate',
    already_imported: 'Already imported',
    invalid: 'Invalid',
} as const;

export const inr = formatInr;

function sumRows(rows: StatementRow[], currency: CurrencyCode) {
    const [incomeMinor, expenseMinor] = rows.reduce(
        ([credit, debit], row) => {
            const minor = toMinorUnits(row.amount, currency);
            return row.amountType === 'Credit' ? [credit + minor, debit] : [credit, debit + minor];
        },
        [0, 0],
    );
    return {
        income: fromMinorUnits(incomeMinor, currency),
        expense: fromMinorUnits(expenseMinor, currency),
        net: fromMinorUnits(incomeMinor - expenseMinor, currency),
    };
}

function previewError(error: unknown): string {
    if (error instanceof Error && error.message.startsWith('This selection is too large')) {
        return error.message;
    }
    return errorMessage(error);
}

interface ReviewProps {
    statement: ParsedStatement;
    envelope: ImportEnvelope;
    bankName: string;
    refresh: number;
    locked: boolean;
    pagesPending?: boolean;
    excludedPages?: number[];
    hasScannedPages?: boolean;
    onOpenPage?: (page: number) => void;
    onEditRecovered?: (row: StatementRow, runningPaise?: number) => void;
    onRemoveRecovered?: (sourceRowId: string) => void;
    onConfirm: (rows: ConfirmedRow[], excluded: number) => void;
    onBack: () => void;
    onCancel: () => void;
}

export default function StatementImportReview({
    statement,
    envelope,
    bankName,
    refresh,
    locked,
    pagesPending,
    excludedPages,
    hasScannedPages,
    onOpenPage,
    onEditRecovered,
    onRemoveRecovered,
    onConfirm,
    onBack,
    onCancel,
}: ReviewProps) {
    const [edited, setEdited] = useState<Map<string, StatementRow>>(new Map());
    const rows = useMemo(() => edited.size ? statement.rows.map(row => edited.get(row.sourceRowId) ?? row) : statement.rows,
        [statement.rows, edited]);
    const review = useMemo(() => edited.size
        ? reconcileReviewedRows(statement, rows, excludedPages ?? []) : statement, [statement, rows, edited, excludedPages]);
    const [preview, setPreview] = useState<Map<string, PreviewRow>>(new Map());
    const reviewed = useRef(new Map<string, PreviewRow>());
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [acknowledged, setAcknowledged] = useState<Map<string, string>>(new Map());
    const [previewing, setPreviewing] = useState(true);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [editingRow, setEditingRow] = useState<StatementRow | null>(null);
    const [duplicateRow, setDuplicateRow] = useState<PreviewRow | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [reviewedDiscrepancy, setReviewedDiscrepancy] = useState<ParsedStatement>();
    const [reviewedScan, setReviewedScan] = useState<ParsedStatement>();
    const [confirmedCurrencyFor, setConfirmedCurrencyFor] = useState<string>();
    const currency = envelope.currency;
    const confirmedCurrency = statement.detectedCurrency === currency || confirmedCurrencyFor === statement.statementHash;

    const heading = useRef<HTMLHeadingElement>(null);
    const lastVerifiedRows = useRef<StatementRow[]>([]);
    const lastRefresh = useRef(-1);

    useEffect(() => {
        heading.current?.focus();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setPreviewing(true);
        setError('');

        // On row edit, only re-preview the modified row(s); on forced refresh, re-preview all rows.
        const rowsToVerify = lastRefresh.current === refresh
            ? rows.filter(row => !lastVerifiedRows.current.includes(row))
            : rows;

        const timer = window.setTimeout(() => {
            previewRows(envelope, rowsToVerify, controller.signal)
                .then(results => {
                    if (controller.signal.aborted) return;

                    const previous = reviewed.current;
                    const ids = new Set(rows.map(row => row.sourceRowId));
                    const nextPreview = new Map([...previous].filter(([id]) => ids.has(id)));
                    for (const result of results) {
                        nextPreview.set(result.sourceRowId, result);
                    }

                    setSelected(current => {
                        const selection = new Set([...current].filter(id => ids.has(id)));
                        for (const result of results) {
                            const before = previous.get(result.sourceRowId);
                            if (result.status === 'ready') {
                                if (before?.status !== 'ready' && selection.size < maxRows) {
                                    selection.add(result.sourceRowId);
                                }
                            } else if (result.sourceConflict || result.status !== 'possible_duplicate' || before?.matchHash !== result.matchHash) {
                                selection.delete(result.sourceRowId);
                            }
                        }
                        return selection;
                    });

                    setAcknowledged(current => {
                        const nextAcks = new Map(current);
                        for (const result of results) {
                            if (nextAcks.get(result.sourceRowId) !== result.matchHash) {
                                nextAcks.delete(result.sourceRowId);
                            }
                        }
                        return nextAcks;
                    });

                    reviewed.current = nextPreview;
                    lastVerifiedRows.current = rows;
                    lastRefresh.current = refresh;
                    setPreview(nextPreview);
                })
                .catch(cause => {
                    if (!controller.signal.aborted) setError(previewError(cause));
                })
                .finally(() => {
                    if (!controller.signal.aborted) setPreviewing(false);
                });
        }, lastVerifiedRows.current.length ? 275 : 0);

        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [envelope, rows, refresh, retry]);

    const searchTerm = search.trim().toLowerCase();
    const filtered = rows.filter(row => (
        (filter === 'all' || preview.get(row.sourceRowId)?.status === filter)
        && (!searchTerm || `${row.description} ${row.reference ?? ''}`.toLowerCase().includes(searchTerm))
    ));

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const shownPage = Math.min(page, totalPages);
    const visible = filtered.slice((shownPage - 1) * pageSize, shownPage * pageSize);

    const blockedRows = new Set(review.issues.filter(issue => issue.blocksRow && issue.sourceRowId && !edited.has(issue.sourceRowId))
        .map(issue => issue.sourceRowId));
    const selectedRows = rows.filter(row => selected.has(row.sourceRowId) && !blockedRows.has(row.sourceRowId));
    const totals = sumRows(selectedRows, currency);
    const possibleDuplicates = Array.from(preview.values()).filter(row => row.status === 'possible_duplicate').length;
    const unreadable = review.issues.filter(issue => issue.sourceRowId && !rows.some(row => row.sourceRowId === issue.sourceRowId));
    const excluded = rows.length - selectedRows.length + unreadable.length;

    const needsAcknowledgment = !review.reconciled;
    const bankDigits = /(?:ending\s+(?:in\s+)?|\baccount\s+|[x*]{2,}\s*)(\d{4})\b/i.exec(bankName)?.[1];
    const bankMismatch = Boolean(statement.maskedAccountHint && bankDigits && statement.maskedAccountHint !== bankDigits);

    const canConfirm = !locked
        && !previewing
        && !error
        && !pagesPending
        && selectedRows.length > 0
        && selectedRows.length <= maxRows
        && confirmedCurrency
        && (!hasScannedPages || reviewedScan === statement)
        && (!(needsAcknowledgment || bankMismatch) || reviewedDiscrepancy === review)
        && selectedRows.every(row => {
            const result = preview.get(row.sourceRowId);
            return result?.status === 'ready'
                || (result?.status === 'possible_duplicate' && !result.sourceConflict && acknowledged.get(row.sourceRowId) === result.matchHash);
        });

    const statementTotals = [
        ['Opening balance', statement.openingBalancePaise],
        ['Deposits', statement.declaredCreditPaise],
        ['Withdrawals', statement.declaredDebitPaise],
        ['Closing balance', statement.closingBalancePaise],
    ] as const;

    function toggleSelection(id: string, checked: boolean) {
        setSelected(current => {
            const next = new Set(current);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    function selectReadyRows() {
        const readyIds = rows
            .filter(row => !blockedRows.has(row.sourceRowId) && preview.get(row.sourceRowId)?.status === 'ready')
            .slice(0, maxRows)
            .map(row => row.sourceRowId);
        setSelected(new Set(readyIds));
    }

    function confirmSelection() {
        if (!canConfirm) return;
        setConfirmOpen(false);
        const confirmed = selectedRows.map(row => {
            const hash = acknowledged.get(row.sourceRowId);
            return hash ? { ...row, allowPossibleDuplicate: true, acknowledgedMatchHash: hash } : row;
        });
        onConfirm(confirmed, excluded);
    }

    return (
        <section className="dashboard-panel import-panel" aria-labelledby="import-review-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="import-review-heading" tabIndex={-1} ref={heading}>Review transactions</h2>
                    <p>
                        {bankName} · {rows.length} transactions found
                        {statement.statementFrom && ` · ${statement.statementFrom} to ${statement.statementTo}`}
                        {statement.maskedAccountHint && ` · Account ending ${statement.maskedAccountHint}`}
                    </p>
                </div>
                {review.reconciled && !bankMismatch ? (
                    <span className="import-status" data-status="ready">
                        <LuCheck aria-hidden="true" />
                        {statement.parserId === 'hdfc-text' ? 'Statement totals reconciled' : 'Running balances reconciled'}
                    </span>
                ) : (
                    <span className="import-status" data-status="possible_duplicate">
                        <LuCircleAlert aria-hidden="true" /> Review required
                    </span>
                )}
            </div>

            {statement.detectedCurrency ? (
                <p>Currency: {currency}</p>
            ) : (
                <label className="import-check">
                    <input
                        type="checkbox"
                        checked={confirmedCurrency}
                        disabled={locked}
                        onChange={event => setConfirmedCurrencyFor(event.target.checked ? statement.statementHash : undefined)}
                    />{' '}
                    This statement uses {currency}
                </label>
            )}

            {hasScannedPages && (
                <label className="import-check">
                    <input type="checkbox" checked={reviewedScan === statement} disabled={locked}
                        onChange={event => setReviewedScan(event.target.checked ? statement : undefined)} />{' '}
                    I checked the scanned transaction dates, amounts and directions
                </label>
            )}

            {statementTotals.some(([, value]) => value !== undefined) && (
                <details className="import-source-totals">
                    <summary>Statement totals</summary>
                    <dl className="import-totals">
                        {statementTotals.map(([label, value]) => (
                            value === undefined ? null : (
                                <div key={label}><dt>{label}</dt><dd>{inr(value / (10 ** currencyExponent(currency)), currency)}</dd></div>
                            )
                        ))}
                    </dl>
                </details>
            )}

            {(needsAcknowledgment || bankMismatch) && (
                <div className="import-warning">
                    <details open={review.issues.length > 0}>
                        <summary>Rows and statement totals needing review</summary>
                        {bankMismatch && <p>The selected bank label and the statement’s account ending differ.</p>}
                        <ul>
                            {review.issues.map((issue, index) => (
                                <li key={index}>
                                    Page {issue.page}{issue.sourceRowId ? ` · ${issue.sourceRowId}` : ''}: {issue.message}
                                    {issue.sourceExcerpt && <span className="import-excerpt">{issue.sourceExcerpt}</span>}
                                </li>
                            ))}
                        </ul>
                    </details>
                    <label className="import-check">
                        <input
                            type="checkbox"
                            checked={reviewedDiscrepancy === review}
                            disabled={locked}
                            onChange={event => setReviewedDiscrepancy(event.target.checked ? review : undefined)}
                        />{' '}
                        I have reviewed the discrepancy
                    </label>
                </div>
            )}

            <div className="import-metrics" aria-label="Selected transactions summary">
                <div><span>Selected</span><strong>{selectedRows.length} / {rows.length}</strong></div>
                <div><span>Income</span><strong>{inr(totals.income, currency)}</strong></div>
                <div><span>Expenses</span><strong>{inr(totals.expense, currency)}</strong></div>
                <div><span>Net</span><strong>{inr(totals.net, currency)}</strong></div>
            </div>

            <div className="import-review-controls">
                <div className="dashboard-field">
                    <label htmlFor="import-status-filter">Status</label>
                    <select
                        id="import-status-filter"
                        className="dashboard-input"
                        value={filter}
                        onChange={event => {
                            setFilter(event.target.value);
                            setPage(1);
                        }}
                    >
                        <option value="all">All</option>
                        <option value="ready">Ready</option>
                        <option value="possible_duplicate">Possible duplicates</option>
                        <option value="already_imported">Already imported</option>
                        <option value="invalid">Invalid</option>
                    </select>
                </div>
                <div className="dashboard-field">
                    <label htmlFor="import-search"><LuSearch aria-hidden="true" /> Search</label>
                    <input
                        id="import-search"
                        type="search"
                        className="dashboard-input"
                        placeholder="Description or reference"
                        value={search}
                        onChange={event => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                    />
                </div>
                <div className="import-actions">
                    <button
                        type="button"
                        className="dashboard-secondary"
                        disabled={locked || previewing || !!error}
                        onClick={selectReadyRows}
                    >
                        Select ready rows
                    </button>
                    <button
                        type="button"
                        className="dashboard-secondary"
                        disabled={locked || !selected.size}
                        onClick={() => setSelected(new Set())}
                    >
                        Deselect all
                    </button>
                </div>
            </div>

            {previewing && <p role="status" className="import-progress">Checking transactions and duplicates…</p>}

            {error && (
                <div role="alert" className="import-warning">
                    {error}{' '}
                    <button type="button" className="dashboard-text-action" onClick={() => setRetry(value => value + 1)}>
                        Retry preview
                    </button>
                </div>
            )}

            {rows.length > maxRows && (
                <p className="import-warning">
                    This statement has {rows.length} transactions. Select up to {maxRows} per import. Open the same statement again to import additional rows.
                </p>
            )}

            {selectedRows.length > maxRows && (
                <p className="import-warning" role="alert">
                    Deselect {selectedRows.length - maxRows} transactions to continue.
                </p>
            )}

            {!visible.length ? (
                <p>No rows match these filters.</p>
            ) : (
                <table className="import-table" aria-label="Statement transactions">
                    <thead>
                        <tr>
                            <th scope="col">Select</th>
                            <th scope="col">Date</th>
                            <th scope="col">Description</th>
                            <th scope="col">Type</th>
                            <th scope="col">Amount</th>
                            <th scope="col">Status</th>
                            <th scope="col">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map(row => {
                            const result = preview.get(row.sourceRowId);
                            const status = result?.status;
                            const label = row.description || row.sourceRowId;
                            const isCredit = row.amountType === 'Credit';
                            const needsRowReview = blockedRows.has(row.sourceRowId) && status !== 'already_imported';
                            const sourcePage = rowPage(row.sourceRowId);
                            const recovered = /-m/.test(row.sourceRowId);
                            const canSelect = !needsRowReview && (status === 'ready'
                                || (status === 'possible_duplicate' && !result?.sourceConflict && acknowledged.get(row.sourceRowId) === result?.matchHash));

                            return (
                                <tr key={row.sourceRowId}>
                                    <td className="import-row-select">
                                        <input
                                            type="checkbox"
                                            aria-label={`Select ${label} (${row.sourceRowId})`}
                                            checked={!needsRowReview && selected.has(row.sourceRowId)}
                                            disabled={locked || previewing || !!error || !canSelect}
                                            onChange={event => toggleSelection(row.sourceRowId, event.target.checked)}
                                        />
                                    </td>
                                    <td className="import-row-date">{row.amountDate || 'Date unreadable'}</td>
                                    <td className="import-row-description">
                                        <strong>{row.description || 'No description'}</strong>
                                        {row.reference && <small>{row.reference}</small>}
                                        {onOpenPage && <small>Page {sourcePage}</small>}
                                        {recovered && <small>Recovered from PDF</small>}
                                    </td>
                                    <td className="import-row-kind">{isCredit ? 'Income' : 'Expense'}</td>
                                    <td
                                        className="import-row-amount dashboard-transaction-amount"
                                        data-type={isCredit ? 'income' : 'expense'}
                                    >
                                        {isCredit ? '+' : '−'}{inr(row.amount, currency)}
                                    </td>
                                    <td className="import-row-status">
                                        <span className="import-status" data-status={needsRowReview ? 'possible_duplicate' : status}>
                                            {needsRowReview ? 'Needs review' : status ? STATUS_LABELS[status] : 'Checking'}
                                        </span>
                                        {result?.issues.map(issue => <small key={issue.field}>{issue.message}</small>)}
                                    </td>
                                    <td className="import-row-actions">
                                        {status === 'already_imported' && result?.transactionId && (
                                            <a className="dashboard-text-action" href={`/dashboard?edit=${encodeURIComponent(result.transactionId)}`}
                                                target="_blank" rel="noopener noreferrer">Edit saved transaction</a>
                                        )}
                                        {onOpenPage && (
                                            <button type="button" className="dashboard-text-action" disabled={locked}
                                                aria-label={`Open page ${sourcePage} for ${label}`} onClick={() => onOpenPage(sourcePage)}>
                                                Source page
                                            </button>
                                        )}
                                        {status !== 'already_imported' && (
                                            <button
                                                type="button"
                                                aria-label={`Edit ${label} (${row.sourceRowId})`}
                                                className="dashboard-text-action"
                                                disabled={locked}
                                                onClick={() => setEditingRow(row)}
                                            >
                                                Edit
                                            </button>
                                        )}
                                        {result?.status === 'possible_duplicate' && (
                                            <button
                                                type="button"
                                                className="dashboard-text-action"
                                                disabled={locked || previewing || !!error || needsRowReview}
                                                onClick={() => setDuplicateRow(result)}
                                            >
                                                Review duplicate
                                            </button>
                                        )}
                                        {recovered && onRemoveRecovered && (
                                            <button type="button" className="dashboard-text-action" disabled={locked}
                                                aria-label={`Remove recovered row ${label}`} onClick={() => onRemoveRecovered(row.sourceRowId)}>
                                                Remove row
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}

            {(filtered.length > 25 || pageSize !== 25) && (
                <div className="import-pagination">
                    <label htmlFor="import-page-size">Rows per page</label>
                    <select
                        id="import-page-size"
                        className="dashboard-input"
                        value={pageSize}
                        onChange={event => {
                            setPageSize(Number(event.target.value));
                            setPage(1);
                        }}
                    >
                        <option value={25}>25</option>
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                    </select>
                    <button
                        type="button"
                        className="dashboard-secondary"
                        onClick={() => setPage(shownPage - 1)}
                        disabled={shownPage <= 1}
                    >
                        Previous
                    </button>
                    <span>{shownPage} / {totalPages}</span>
                    <button
                        type="button"
                        className="dashboard-secondary"
                        onClick={() => setPage(shownPage + 1)}
                        disabled={shownPage >= totalPages}
                    >
                        Next
                    </button>
                </div>
            )}

            <div className="import-footer">
                <p>{excluded} excluded · {possibleDuplicates} possible {possibleDuplicates === 1 ? 'duplicate' : 'duplicates'}</p>
                <div className="import-actions">
                    <button type="button" className="dashboard-secondary" disabled={locked} onClick={onBack}>
                        Back to upload
                    </button>
                    <button type="button" className="dashboard-secondary" disabled={locked} onClick={onCancel}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="dashboard-primary"
                        disabled={!canConfirm}
                        onClick={() => setConfirmOpen(true)}
                    >
                        Import {selectedRows.length} {selectedRows.length === 1 ? 'transaction' : 'transactions'}
                    </button>
                </div>
            </div>

            {editingRow && (
                <RowEditorDialog
                    row={editingRow}
                    currency={currency}
                    runningPaise={statement.evidence?.[editingRow.sourceRowId]?.runningPaise}
                    onCancel={() => setEditingRow(null)}
                    onSave={(updated, runningPaise) => {
                        setPreviewing(true);
                        if (onEditRecovered && /-m/.test(updated.sourceRowId)) onEditRecovered(updated, runningPaise);
                        else setEdited(current => new Map(current).set(updated.sourceRowId, updated));
                        setEditingRow(null);
                    }}
                />
            )}

            {duplicateRow && (
                <DuplicateReviewDialog
                    duplicate={duplicateRow}
                    onCancel={() => setDuplicateRow(null)}
                    onExclude={() => {
                        toggleSelection(duplicateRow.sourceRowId, false);
                        setDuplicateRow(null);
                    }}
                    onKeepBoth={() => {
                        if (duplicateRow.sourceConflict) return;
                        if (duplicateRow.matchHash) {
                            setAcknowledged(current => new Map(current).set(duplicateRow.sourceRowId, duplicateRow.matchHash!));
                        }
                        toggleSelection(duplicateRow.sourceRowId, true);
                        setDuplicateRow(null);
                    }}
                />
            )}

            {confirmOpen && (
                <ConfirmImportDialog
                    bankName={bankName}
                    currency={currency}
                    selectedCount={selectedRows.length}
                    totals={totals}
                    excluded={excluded}
                    excludedPages={excludedPages?.length ?? 0}
                    canConfirm={canConfirm}
                    onCancel={() => setConfirmOpen(false)}
                    onConfirm={confirmSelection}
                />
            )}
        </section>
    );
}
