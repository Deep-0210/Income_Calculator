import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMoney, formatSignedMoney, fromMinorUnits, toMinorUnits } from '../Utils/currency';
import { errorMessage } from '../Service/Service';
import { maxRows, previewRows } from '../Service/StatementImport';
import { suggestDescription, type DescriptionSuggestion } from '../Service/StatementParsers/DescriptionSuggestion';
import { reconcileReviewedRows } from '../Service/StatementReview';
import { RowEditorDialog } from './StatementImport/ImportRowDialogs';
import { ImportEnvelope, ParsedStatement, PreviewRow, StatementRow } from './Types/StatementImport';

const defaultPageSize = 10;
const filters = [
    { value: 'all', label: 'All transactions' },
    { value: 'Debit', label: 'Debits' },
    { value: 'Credit', label: 'Credits' },
] as const;
type TransactionFilter = typeof filters[number]['value'];

const statusLabels: Record<PreviewRow['status'], string> = {
    ready: 'Ready',
    already_imported: 'Already imported',
    possible_duplicate: 'Possible duplicate',
    invalid: 'Invalid',
};

function sameValues(a: StatementRow, b: StatementRow) {
    return a.amountDate === b.amountDate && a.amount === b.amount && a.amountType === b.amountType
        && a.description === b.description && (a.reference ?? '') === (b.reference ?? '');
}

interface ReviewProps {
    statement: ParsedStatement;
    envelope: ImportEnvelope;
    bankName: string;
    refresh: number;
    locked: boolean;
    redact?: (text: string) => string;
    onBack: () => void;
    onConfirm: (rows: StatementRow[]) => void;
}

export default function StatementImportReview({ statement, envelope, bankName, refresh, locked, redact, onBack, onConfirm }: ReviewProps) {
    const [preview, setPreview] = useState<{ refresh: number; input: StatementRow[]; rows: PreviewRow[] }>();
    const [edits, setEdits] = useState<Map<string, StatementRow>>(new Map());
    const [dismissed, setDismissed] = useState<Set<string>>(new Set());
    const [appliedSuggestions, setAppliedSuggestions] = useState<Set<string>>(new Set());
    const [editing, setEditing] = useState<StatementRow>();
    const [acknowledged, setAcknowledged] = useState<StatementRow[]>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [filter, setFilter] = useState<TransactionFilter>('all');
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState<number | 'all'>(defaultPageSize);
    const heading = useRef<HTMLHeadingElement>(null);
    const { currency } = envelope;
    const rows = useMemo(() => edits.size ? statement.rows.map(row => edits.get(row.sourceRowId) ?? row) : statement.rows, [statement.rows, edits]);

    useEffect(() => { heading.current?.focus(); }, []);

    useEffect(() => {
        const controller = new AbortController();
        setPreview(undefined);
        setError('');
        if (rows.length > maxRows) return;
        const delayMs = edits.size > 0 || retry > 0 ? 150 : 0;
        const timer = window.setTimeout(() => {
            previewRows(envelope, rows, controller.signal)
                .then(results => {
                    if (!controller.signal.aborted) setPreview({ refresh, input: rows, rows: results });
                })
                .catch(cause => {
                    if (!controller.signal.aborted) {
                        const message = cause instanceof Error && cause.message.startsWith('This selection is too large')
                            ? 'This PDF has too much transaction data for one import.'
                            : errorMessage(cause);
                        setError(message);
                    }
                });
        }, delayMs);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [envelope, rows, refresh, retry, edits.size]);

    const checked = preview?.refresh === refresh && preview.input === rows ? preview.rows : undefined;
    const byId = useMemo(() => new Map(checked?.map(row => [row.sourceRowId, row.status])), [checked]);
    const originalById = useMemo(() => new Map(statement.rows.map(row => [row.sourceRowId, row])), [statement.rows]);
    const suggestions = useMemo(() => {
        const map = new Map<string, DescriptionSuggestion>();
        for (const original of statement.rows) {
            if (byId.get(original.sourceRowId) === 'already_imported') continue;
            const suggestion = suggestDescription(original, redact);
            if (suggestion) map.set(original.sourceRowId, suggestion);
        }
        return map;
    }, [statement.rows, byId, redact]);

    const pendingSuggestions = useMemo(() => {
        const items: { row: StatementRow; suggested: string }[] = [];
        for (const row of rows) {
            const status = byId.get(row.sourceRowId);
            if (!status || status === 'already_imported') continue;
            if (dismissed.has(row.sourceRowId) || appliedSuggestions.has(row.sourceRowId)) continue;
            const original = originalById.get(row.sourceRowId);
            if (!original || row.description !== original.description) continue;
            const suggestion = suggestions.get(row.sourceRowId);
            if (suggestion) items.push({ row, suggested: suggestion.suggested });
        }
        return items;
    }, [rows, byId, dismissed, appliedSuggestions, originalById, suggestions]);
    const ready = rows.filter(row => byId.get(row.sourceRowId) === 'ready');
    const alreadyImported = rows.filter(row => byId.get(row.sourceRowId) === 'already_imported').length;
    const complete = Boolean(checked) && ready.length + alreadyImported === rows.length;
    const debitCount = rows.filter(row => row.amountType === 'Debit').length;
    const filterCounts = { all: rows.length, Debit: debitCount, Credit: rows.length - debitCount };
    const filtered = filter === 'all' ? rows : rows.filter(row => row.amountType === filter);
    const previewSize = pageSize === 'all' ? Math.max(filtered.length, 1) : pageSize;
    const maxPage = Math.max(0, Math.ceil(filtered.length / previewSize) - 1);
    const currentPage = Math.min(page, maxPage);
    const firstRow = currentPage * previewSize;
    const [deposits, withdrawals] = ready.reduce(([credit, debit], row) => {
        const minor = toMinorUnits(row.amount, currency);
        return row.amountType === 'Credit' ? [credit + minor, debit] : [credit, debit + minor];
    }, [0, 0]);
    const amount = (minor: number) => formatMoney(fromMinorUnits(minor, currency), currency, false);
    const net = deposits - withdrawals;
    const checking = !checked && !error && rows.length <= maxRows;
    const balanceIssue = useMemo(() => {
        if (!rows.some((row, index) => row.amount !== statement.rows[index].amount || row.amountType !== statement.rows[index].amountType)) return;
        // Balances are printed in the original statement order even if a transaction date is edited.
        const movements = rows.map((row, index) => ({ ...row, amountDate: statement.rows[index].amountDate }));
        return reconcileReviewedRows(statement, movements, []).issues.find(issue => issue.reconciliation && !issue.reconciliationUnavailable);
    }, [rows, statement]);
    const canImport = complete && ready.length > 0 && !locked && !editing && !error && (!balanceIssue || acknowledged === rows);

    function saveEdit(row: StatementRow) {
        setEditing(undefined);
        const original = statement.rows.find(item => item.sourceRowId === row.sourceRowId);
        const status = byId.get(row.sourceRowId);
        if (!original || locked || !status || status === 'already_imported') return;
        if (sameValues(row, edits.get(row.sourceRowId) ?? original)) return;
        setEdits(current => {
            const next = new Map(current);
            if (sameValues(row, original)) next.delete(row.sourceRowId);
            else next.set(row.sourceRowId, row);
            return next;
        });
        const suggestion = suggestions.get(row.sourceRowId);
        setAppliedSuggestions(current => {
            const next = new Set(current);
            if (suggestion && row.description === suggestion.suggested) next.add(row.sourceRowId);
            else next.delete(row.sourceRowId);
            return next;
        });
        setAcknowledged(undefined);
    }

    function acceptSuggestion(row: StatementRow, suggested: string) {
        const status = byId.get(row.sourceRowId);
        if (locked || !status || status === 'already_imported') return;
        const original = originalById.get(row.sourceRowId);
        if (!original) return;
        const updated: StatementRow = { ...row, description: suggested };
        setEdits(current => {
            const next = new Map(current);
            if (sameValues(updated, original)) next.delete(row.sourceRowId);
            else next.set(row.sourceRowId, updated);
            return next;
        });
        setAppliedSuggestions(current => new Set(current).add(row.sourceRowId));
        setDismissed(current => {
            if (!current.has(row.sourceRowId)) return current;
            const next = new Set(current);
            next.delete(row.sourceRowId);
            return next;
        });
        setAcknowledged(undefined);
    }

    function dismissSuggestion(sourceRowId: string) {
        if (locked) return;
        setDismissed(current => new Set(current).add(sourceRowId));
    }

    function undoSuggestion(sourceRowId: string) {
        if (locked) return;
        const original = originalById.get(sourceRowId);
        if (!original) return;
        setEdits(current => {
            const existing = current.get(sourceRowId);
            if (!existing) return current;
            const restored: StatementRow = { ...existing, description: original.description };
            const next = new Map(current);
            if (sameValues(restored, original)) next.delete(sourceRowId);
            else next.set(sourceRowId, restored);
            return next;
        });
        setAppliedSuggestions(current => {
            if (!current.has(sourceRowId)) return current;
            const next = new Set(current);
            next.delete(sourceRowId);
            return next;
        });
        setAcknowledged(undefined);
    }

    function applyAllSuggestions() {
        if (locked || !pendingSuggestions.length) return;
        setEdits(current => {
            const next = new Map(current);
            for (const { row, suggested } of pendingSuggestions) {
                next.set(row.sourceRowId, { ...row, description: suggested });
            }
            return next;
        });
        setAppliedSuggestions(current => {
            const next = new Set(current);
            for (const { row } of pendingSuggestions) next.add(row.sourceRowId);
            return next;
        });
        setAcknowledged(undefined);
    }

    return (
        <section className="dashboard-panel import-panel" aria-labelledby="import-review-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="import-review-heading" ref={heading} tabIndex={-1}>Review transactions</h2>
                    <p>{bankName} ({currency}) · {statement.rows.length} transactions found</p>
                </div>
            </div>

            {statement.rows.length > maxRows && <p className="import-warning" role="alert">This statement exceeds the 1,000-transaction limit. Download a statement for a shorter date range.</p>}
            {checking && <p role="status">Checking for duplicates…</p>}
            {error && (
                <div className="import-warning" role="alert">
                    {error}{' '}
                    <button type="button" className="dashboard-text-action" disabled={locked} onClick={() => setRetry(value => value + 1)}>Retry check</button>
                </div>
            )}
            {checked && !complete && (
                <p className="import-warning" role="alert">
                    {checked.some(row => row.status === 'possible_duplicate')
                        ? 'Some transactions may already exist. This statement could not be imported safely.'
                        : 'Some transactions could not be verified. Try a PDF downloaded directly from your bank.'}
                </p>
            )}
            {complete && (
                <div className="import-preview-summary">
                    <dl className="import-preview-totals">
                        <div data-flow="Debit"><dt>Debits to import</dt><dd>{amount(withdrawals)}</dd></div>
                        <div data-flow="Credit"><dt>Credits to import</dt><dd>{amount(deposits)}</dd></div>
                        <div><dt>Net to import</dt><dd>{formatSignedMoney(fromMinorUnits(net, currency), currency, false)}</dd></div>
                    </dl>
                    <p className="import-preview-counts">{ready.length} new · {alreadyImported} already imported</p>
                </div>
            )}

            <div className="import-preview-controls">
                <div className="import-preview-filters" role="group" aria-label="Filter transactions by type">
                    {filters.map(({ value, label }) => (
                        <button key={value} type="button" aria-pressed={filter === value} onClick={() => {
                            setFilter(value);
                            setPage(0);
                        }}>
                            {label} <span>({filterCounts[value]})</span>
                        </button>
                    ))}
                </div>
                <div className="import-preview-tools">
                    {pendingSuggestions.length >= 2 && (
                        <button type="button" className="dashboard-secondary import-suggestion-apply-all"
                            disabled={locked || !checked}
                            onClick={applyAllSuggestions}>
                            Apply all suggestions ({pendingSuggestions.length})
                        </button>
                    )}
                    {rows.length > defaultPageSize && (
                        <label className="import-preview-size">
                            Rows per page
                            <select className="dashboard-input" value={pageSize} onChange={event => {
                                const size = event.target.value;
                                setPageSize(size === 'all' ? 'all' : Number(size));
                                setPage(0);
                            }}>
                                <option value={defaultPageSize}>{defaultPageSize}</option>
                                <option value={25}>25</option>
                                <option value={50}>50</option>
                                <option value="all">Show all</option>
                            </select>
                        </label>
                    )}
                </div>
            </div>

            <div className="import-preview-table-wrap" tabIndex={0} role="region" aria-label="Transaction list">
                <table className="import-preview-table" role="table" aria-label="Parsed transactions">
                    <thead role="rowgroup"><tr role="row">
                        <th scope="col">Date</th>
                        <th scope="col">Description</th>
                        <th scope="col" className="import-preview-money" data-flow="Debit">Debit</th>
                        <th scope="col" className="import-preview-money" data-flow="Credit">Credit</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="import-preview-actions">Actions</th>
                    </tr></thead>
                    <tbody role="rowgroup">
                        {!filtered.length && (
                            <tr role="row" className="import-preview-empty">
                                <td role="cell" colSpan={6}>No {filter === 'all' ? 'transactions' : `${filter.toLowerCase()} transactions`} on this statement.</td>
                            </tr>
                        )}
                        {filtered.slice(firstRow, firstRow + previewSize).map(row => {
                            const status = byId.get(row.sourceRowId);
                            const displayedAmount = formatMoney(row.amount, currency, false);
                            const original = originalById.get(row.sourceRowId);
                            const suggestion = suggestions.get(row.sourceRowId);
                            const applied = appliedSuggestions.has(row.sourceRowId)
                                && status !== 'already_imported'
                                && suggestion !== undefined
                                && row.description === suggestion.suggested;
                            const showSuggestion = Boolean(
                                suggestion
                                && status !== 'already_imported'
                                && !dismissed.has(row.sourceRowId)
                                && !applied
                                && original
                                && row.description === original.description,
                            );
                            return (
                                <tr key={row.sourceRowId} role="row">
                                    <td role="cell" className="import-preview-date">{row.amountDate}</td>
                                    <td role="cell" className="import-preview-description">
                                        {row.description || '—'}
                                        {(edits.has(row.sourceRowId) || applied) && (
                                            <span className="import-preview-meta">
                                                {edits.has(row.sourceRowId) && <small className="import-preview-edited">Edited</small>}
                                                {applied && (
                                                    <button type="button" className="dashboard-text-action import-suggestion-undo" disabled={locked}
                                                        aria-label={`Undo suggested description on ${row.amountDate}`}
                                                        onClick={() => undoSuggestion(row.sourceRowId)}>
                                                        Undo
                                                    </button>
                                                )}
                                            </span>
                                        )}
                                        {showSuggestion && suggestion && (
                                            <div className="import-suggestion" role="group" aria-label={`Description suggestion on ${row.amountDate}`}>
                                                <span className="import-suggestion-label">
                                                    Suggested: <q>{suggestion.suggested}</q>
                                                </span>
                                                <span className="import-suggestion-actions">
                                                    <button type="button" className="dashboard-text-action" disabled={locked || !status}
                                                        aria-label={`Use suggested description "${suggestion.suggested}" on ${row.amountDate}`}
                                                        onClick={() => acceptSuggestion(row, suggestion.suggested)}>
                                                        Use
                                                    </button>
                                                    <button type="button" className="dashboard-text-action import-suggestion-dismiss" disabled={locked}
                                                        aria-label={`Dismiss suggested description on ${row.amountDate}`}
                                                        onClick={() => dismissSuggestion(row.sourceRowId)}>
                                                        Dismiss
                                                    </button>
                                                </span>
                                            </div>
                                        )}
                                    </td>
                                    {(['Debit', 'Credit'] as const).map(type => (
                                        <td key={type} role="cell" className="import-preview-money" data-flow={type} data-empty={row.amountType !== type}>
                                            {row.amountType === type ? (
                                                <><span className="import-preview-mobile-kind" aria-hidden="true">{type}</span> {displayedAmount}</>
                                            ) : <span aria-hidden="true">—</span>}
                                        </td>
                                    ))}
                                    <td role="cell" className="import-preview-status">
                                        {status ? <span className="import-status" data-status={status}>{statusLabels[status]}</span> : '—'}
                                    </td>
                                    <td role="cell" className="import-preview-actions">
                                        {status !== 'already_imported' && (
                                            <button type="button" className="dashboard-text-action" disabled={locked || !status}
                                                aria-label={`Edit ${row.description || 'transaction'} on ${row.amountDate}`}
                                                onClick={() => setEditing(row)}>
                                                Edit
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {maxPage > 0 && (
                <div className="import-pagination" role="group" aria-label="Preview pages">
                    <button type="button" className="dashboard-secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
                    <span>Page {currentPage + 1} of {maxPage + 1}</span>
                    <button type="button" className="dashboard-secondary" disabled={currentPage === maxPage} onClick={() => setPage(currentPage + 1)}>Next</button>
                </div>
            )}

            {balanceIssue && (
                <div className="import-warning">
                    <p role="status">{balanceIssue.message}</p>
                    <label className="import-check">
                        <input type="checkbox" checked={acknowledged === rows} disabled={locked}
                            onChange={event => setAcknowledged(event.target.checked ? rows : undefined)} />
                        I checked the difference and want to import the edited transactions.
                    </label>
                </div>
            )}
            <div className="import-actions">
                <button type="button" className="dashboard-secondary" disabled={locked} onClick={onBack}>Back to upload</button>
                {complete && ready.length > 0 && (
                    <button type="button" className="dashboard-primary" disabled={!canImport}
                        onClick={() => { if (canImport) onConfirm(ready); }}>
                        Import {ready.length} {ready.length === 1 ? 'transaction' : 'transactions'}
                    </button>
                )}
            </div>
            {editing && <RowEditorDialog row={editing} currency={currency} onSave={saveEdit} onCancel={() => setEditing(undefined)} />}
        </section>
    );
}
