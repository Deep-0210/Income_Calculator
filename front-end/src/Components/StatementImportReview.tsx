import { useEffect, useMemo, useRef, useState } from 'react';
import { LuPencil, LuRotateCcw, LuSearch, LuSparkles } from 'react-icons/lu';
import { formatMoney, formatSignedMoney, fromMinorUnits, toMinorUnits } from '../Utils/currency';
import { errorMessage } from '../Service/Service';
import { previewRows } from '../Service/StatementImport';
import { suggestDescription, extractCounterpartyKey, adaptDescriptionDirection, type DescriptionSuggestion } from '../Service/StatementParsers/DescriptionSuggestion';
import { reconcileReviewedRows } from '../Service/StatementReview';
import { RowEditOptions, RowEditorDialog } from './StatementImport/ImportRowDialogs';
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
    const [inlineEdit, setInlineEdit] = useState<{ sourceRowId: string; value: string; applyToSimilar: boolean } | null>(null);
    const [editing, setEditing] = useState<StatementRow>();
    const [acknowledged, setAcknowledged] = useState<StatementRow[]>();
    const [verifying, setVerifying] = useState(false);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [filter, setFilter] = useState<TransactionFilter>('all');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState<number | 'all'>(defaultPageSize);
    const heading = useRef<HTMLHeadingElement>(null);
    const finalCheckRef = useRef<AbortController>();
    const { currency } = envelope;
    const rows = useMemo(() => edits.size ? statement.rows.map(row => edits.get(row.sourceRowId) ?? row) : statement.rows, [statement.rows, edits]);
    const latestRowsRef = useRef(rows);
    latestRowsRef.current = rows;

    useEffect(() => { heading.current?.focus(); }, []);

    useEffect(() => {
        return () => finalCheckRef.current?.abort();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setPreview(undefined);
        setError('');
        const snapshot = latestRowsRef.current;
        if (!snapshot.length) return;
        previewRows(envelope, snapshot, controller.signal)
            .then(results => {
                if (!controller.signal.aborted) setPreview({ refresh, input: snapshot, rows: results });
            })
            .catch(cause => {
                if (!controller.signal.aborted) {
                    const message = cause instanceof Error && cause.message.startsWith('This selection is too large')
                        ? 'This PDF has too much transaction data for one import.'
                        : errorMessage(cause);
                    setError(message);
                }
            });
        return () => {
            controller.abort();
        };
    }, [envelope, statement.rows, refresh, retry]);

    const checked = preview?.refresh === refresh ? preview.rows : undefined;
    const checkedInputById = useMemo(
        () => new Map(preview?.refresh === refresh ? preview.input.map(row => [row.sourceRowId, row]) : []),
        [preview, refresh],
    );
    const checkedStatusById = useMemo(() => new Map(checked?.map(row => [row.sourceRowId, row.status])), [checked]);
    const byId = useMemo(() => {
        const map = new Map<string, PreviewRow['status']>();
        if (!checked) return map;
        for (const row of rows) {
            const initialStatus = checkedStatusById.get(row.sourceRowId);
            if (!initialStatus) continue;
            if (initialStatus === 'already_imported') {
                map.set(row.sourceRowId, 'already_imported');
                continue;
            }
            const checkedRow = checkedInputById.get(row.sourceRowId);
            // Keep locally edited rows responsive in browser state; final duplicate verification runs once before save.
            map.set(row.sourceRowId, checkedRow && !sameValues(row, checkedRow) ? 'ready' : initialStatus);
        }
        return map;
    }, [checked, checkedInputById, checkedStatusById, rows]);
    const needsFinalCheck = useMemo(
        () => Boolean(checked) && rows.some(row => {
            const checkedRow = checkedInputById.get(row.sourceRowId);
            return !checkedRow || !sameValues(row, checkedRow);
        }),
        [checked, checkedInputById, rows],
    );
    const originalById = useMemo(() => new Map(statement.rows.map(row => [row.sourceRowId, row])), [statement.rows]);
    const counterpartyKeys = useMemo(() => {
        const map = new Map<string, string>();
        for (const original of statement.rows) {
            const key = extractCounterpartyKey(original);
            if (key) map.set(original.sourceRowId, key);
        }
        return map;
    }, [statement.rows]);
    const suggestions = useMemo(() => {
        const map = new Map<string, DescriptionSuggestion>();
        for (const original of statement.rows) {
            if (byId.get(original.sourceRowId) === 'already_imported') continue;
            const suggestion = suggestDescription(original, redact);
            if (suggestion) map.set(original.sourceRowId, suggestion);
        }
        return map;
    }, [statement.rows, byId, redact]);

    function similarEditableRows(sourceRowId: string) {
        const key = counterpartyKeys.get(sourceRowId);
        if (!key) return [];
        return rows.filter(item => {
            if (item.sourceRowId === sourceRowId) return false;
            const status = byId.get(item.sourceRowId);
            return Boolean(status) && status !== 'already_imported' && counterpartyKeys.get(item.sourceRowId) === key;
        });
    }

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
    const normalizedSearch = search.trim().toLowerCase();
    const filtered = useMemo(() => rows.filter(row => {
        if (filter !== 'all' && row.amountType !== filter) return false;
        if (!normalizedSearch) return true;
        return row.description.toLowerCase().includes(normalizedSearch)
            || row.amountDate.includes(normalizedSearch);
    }), [rows, filter, normalizedSearch]);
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
    const checking = !checked && !error && rows.length > 0;
    const balanceIssue = useMemo(() => {
        if (!rows.some((row, index) => row.amount !== statement.rows[index].amount || row.amountType !== statement.rows[index].amountType)) return;
        // Balances are printed in the original statement order even if a transaction date is edited.
        const movements = rows.map((row, index) => ({ ...row, amountDate: statement.rows[index].amountDate }));
        return reconcileReviewedRows(statement, movements, []).issues.find(issue => issue.reconciliation && !issue.reconciliationUnavailable);
    }, [rows, statement]);
    const actionsLocked = locked || verifying;
    const canImport = complete && ready.length > 0 && !actionsLocked && !editing && !inlineEdit && !error && (!balanceIssue || acknowledged === rows);

    function applyDescriptionUpdate(sourceRowId: string, updatedRow: StatementRow, applyToSimilar: boolean) {
        const similar = applyToSimilar ? similarEditableRows(sourceRowId) : [];
        setEdits(current => {
            const next = new Map(current);
            const primaryOriginal = originalById.get(sourceRowId);
            if (primaryOriginal) {
                if (sameValues(updatedRow, primaryOriginal)) next.delete(sourceRowId);
                else next.set(sourceRowId, updatedRow);
            }
            for (const target of similar) {
                const targetOriginal = originalById.get(target.sourceRowId);
                if (!targetOriginal) continue;
                const adapted = adaptDescriptionDirection(updatedRow.description, target.amountType);
                const nextDescription = (redact ? redact(adapted) : adapted).trim().slice(0, 500);
                const updatedTarget: StatementRow = { ...target, description: nextDescription };
                if (sameValues(updatedTarget, targetOriginal)) next.delete(target.sourceRowId);
                else next.set(target.sourceRowId, updatedTarget);
            }
            return next;
        });
        setAppliedSuggestions(current => {
            const next = new Set(current);
            const primarySuggestion = suggestions.get(sourceRowId);
            if (primarySuggestion && updatedRow.description === primarySuggestion.suggested) next.add(sourceRowId);
            else next.delete(sourceRowId);
            for (const target of similar) {
                const targetSuggestion = suggestions.get(target.sourceRowId);
                const adapted = adaptDescriptionDirection(updatedRow.description, target.amountType);
                if (targetSuggestion && adapted === targetSuggestion.suggested) next.add(target.sourceRowId);
                else next.delete(target.sourceRowId);
            }
            return next;
        });
        setAcknowledged(undefined);
    }

    function nextEditableRowAfter(sourceRowId: string) {
        const currentIndex = filtered.findIndex(item => item.sourceRowId === sourceRowId);
        if (currentIndex < 0) return undefined;
        for (let index = currentIndex + 1; index < filtered.length; index++) {
            const candidate = filtered[index];
            const status = byId.get(candidate.sourceRowId);
            if (status && status !== 'already_imported') {
                return { row: candidate, pageIndex: Math.floor(index / previewSize) };
            }
        }
        return undefined;
    }

    function saveEdit(row: StatementRow, _runningPaise?: number, options?: RowEditOptions) {
        const original = originalById.get(row.sourceRowId);
        const status = byId.get(row.sourceRowId);
        const nextEntry = options?.editNext ? nextEditableRowAfter(row.sourceRowId) : undefined;
        setEditing(nextEntry?.row);
        if (nextEntry && nextEntry.pageIndex !== currentPage) {
            setPage(nextEntry.pageIndex);
        }
        if (!original || locked || !status || status === 'already_imported') return;
        const applySimilar = Boolean(options?.applyToSimilar);
        const currentValue = edits.get(row.sourceRowId) ?? original;
        if (sameValues(row, currentValue) && !applySimilar) return;
        applyDescriptionUpdate(row.sourceRowId, row, applySimilar);
    }

    function openInlineEdit(row: StatementRow, initialValue: string) {
        if (locked) return;
        const status = byId.get(row.sourceRowId);
        if (!status || status === 'already_imported') return;
        setInlineEdit({ sourceRowId: row.sourceRowId, value: initialValue, applyToSimilar: false });
    }

    function saveInlineEdit() {
        if (!inlineEdit || locked) return;
        const target = rows.find(item => item.sourceRowId === inlineEdit.sourceRowId);
        const status = byId.get(inlineEdit.sourceRowId);
        if (!target || !status || status === 'already_imported') {
            setInlineEdit(null);
            return;
        }
        const cleaned = (redact ? redact(inlineEdit.value) : inlineEdit.value).trim().slice(0, 500);
        const updated: StatementRow = { ...target, description: cleaned };
        const sameAsCurrent = sameValues(updated, target);
        if (!sameAsCurrent || inlineEdit.applyToSimilar) {
            applyDescriptionUpdate(target.sourceRowId, updated, inlineEdit.applyToSimilar);
        }
        setInlineEdit(null);
    }

    function resetRow(sourceRowId: string) {
        if (locked) return;
        setEdits(current => {
            if (!current.has(sourceRowId)) return current;
            const next = new Map(current);
            next.delete(sourceRowId);
            return next;
        });
        setAppliedSuggestions(current => {
            if (!current.has(sourceRowId)) return current;
            const next = new Set(current);
            next.delete(sourceRowId);
            return next;
        });
        setInlineEdit(current => current?.sourceRowId === sourceRowId ? null : current);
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

    async function handleConfirm() {
        if (!canImport) return;
        if (!needsFinalCheck) {
            onConfirm(ready);
            return;
        }
        finalCheckRef.current?.abort();
        const controller = new AbortController();
        finalCheckRef.current = controller;
        setVerifying(true);
        setError('');
        const snapshot = rows;
        try {
            const results = await previewRows(envelope, snapshot, controller.signal);
            if (controller.signal.aborted) return;
            setPreview({ refresh, input: snapshot, rows: results });
            const latestById = new Map(results.map(item => [item.sourceRowId, item.status]));
            const latestReady = snapshot.filter(row => latestById.get(row.sourceRowId) === 'ready');
            const latestImported = snapshot.filter(row => latestById.get(row.sourceRowId) === 'already_imported').length;
            if (latestReady.length + latestImported === snapshot.length && latestReady.length > 0) {
                onConfirm(latestReady);
            }
        } catch (cause) {
            if (!controller.signal.aborted) {
                const message = cause instanceof Error && cause.message.startsWith('This selection is too large')
                    ? 'This PDF has too much transaction data for one import.'
                    : errorMessage(cause);
                setError(message);
            }
        } finally {
            if (!controller.signal.aborted) setVerifying(false);
        }
    }

    return (
        <section className="dashboard-panel import-panel" aria-labelledby="import-review-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="import-review-heading" ref={heading} tabIndex={-1}>Review transactions</h2>
                    <p>{bankName} ({currency}) · {statement.rows.length} transactions found</p>
                </div>
            </div>

            {checking && <p role="status">Checking for duplicates…</p>}
            {verifying && <p role="status">Verifying edited transactions…</p>}
            {error && (
                <div className="import-warning" role="alert">
                    {error}{' '}
                    <button type="button" className="dashboard-text-action" disabled={actionsLocked} onClick={() => setRetry(value => value + 1)}>Retry check</button>
                </div>
            )}
            {checked && (!complete || (!needsFinalCheck && ready.length + alreadyImported !== rows.length)) && (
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
                    <div className="import-preview-search">
                        <LuSearch aria-hidden="true" />
                        <input
                            type="search"
                            className="dashboard-input"
                            aria-label="Search imported transactions"
                            placeholder="Search descriptions…"
                            value={search}
                            onChange={event => {
                                setSearch(event.target.value);
                                setPage(0);
                            }}
                        />
                    </div>
                    {pendingSuggestions.length >= 2 && (
                        <button type="button" className="dashboard-secondary import-suggestion-apply-all"
                            disabled={locked || !checked}
                            onClick={applyAllSuggestions}>
                            <LuSparkles aria-hidden="true" />
                            <span>Apply all suggestions ({pendingSuggestions.length})</span>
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
                                <td role="cell" colSpan={6}>
                                    {normalizedSearch ? (
                                        <>
                                            No transactions matching "{search.trim()}".{' '}
                                            <button type="button" className="dashboard-text-action" onClick={() => setSearch('')}>Clear search</button>
                                        </>
                                    ) : (
                                        <>No {filter === 'all' ? 'transactions' : `${filter.toLowerCase()} transactions`} on this statement.</>
                                    )}
                                </td>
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
                            const isInlineEditing = inlineEdit?.sourceRowId === row.sourceRowId;
                            const inlineSimilarCount = isInlineEditing ? similarEditableRows(row.sourceRowId).length : 0;
                            const showSuggestion = Boolean(
                                suggestion
                                && !isInlineEditing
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
                                        {isInlineEditing && inlineEdit ? (
                                            <div className="import-inline-edit">
                                                <input
                                                    type="text"
                                                    className="dashboard-input import-inline-input"
                                                    aria-label={`Edit description on ${row.amountDate}`}
                                                    maxLength={500}
                                                    autoFocus
                                                    value={inlineEdit.value}
                                                    onChange={event => setInlineEdit(current => current ? { ...current, value: event.target.value } : null)}
                                                    onKeyDown={event => {
                                                        if (event.key === 'Enter') {
                                                            event.preventDefault();
                                                            saveInlineEdit();
                                                        } else if (event.key === 'Escape') {
                                                            event.preventDefault();
                                                            setInlineEdit(null);
                                                        }
                                                    }}
                                                />
                                                <div className="import-inline-edit-bar">
                                                    {inlineSimilarCount > 0 && (
                                                        <label className="import-inline-similar">
                                                            <input
                                                                type="checkbox"
                                                                checked={inlineEdit.applyToSimilar}
                                                                onChange={event => setInlineEdit(current => current ? { ...current, applyToSimilar: event.target.checked } : null)}
                                                            />
                                                            Update {inlineSimilarCount} similar
                                                        </label>
                                                    )}
                                                    <div className="import-inline-edit-actions">
                                                        <button type="button" className="dashboard-text-action" disabled={locked}
                                                            onClick={saveInlineEdit}>
                                                            Save
                                                        </button>
                                                        <button type="button" className="dashboard-text-action import-suggestion-dismiss" disabled={locked}
                                                            onClick={() => setInlineEdit(null)}>
                                                            Cancel
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                                <div className="import-description-line">
                                                    <span
                                                        className="import-description-text"
                                                        onDoubleClick={() => {
                                                            if (status && status !== 'already_imported') {
                                                                openInlineEdit(row, showSuggestion && suggestion ? suggestion.suggested : row.description);
                                                            }
                                                        }}
                                                    >
                                                        {row.description || '—'}
                                                    </span>
                                                    {status !== 'already_imported' && status && (
                                                        <button
                                                            type="button"
                                                            className="dashboard-text-action import-edit-trigger"
                                                            disabled={locked}
                                                            aria-label={`Edit description for ${row.description || 'transaction'} on ${row.amountDate}`}
                                                            onClick={() => openInlineEdit(row, row.description)}
                                                        >
                                                            Edit
                                                        </button>
                                                    )}
                                                </div>
                                                {(edits.has(row.sourceRowId) || applied) && (
                                                    <span className="import-preview-meta">
                                                        {edits.has(row.sourceRowId) && (
                                                            <small className="import-preview-edited" title={original?.description}>Edited</small>
                                                        )}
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
                                                            <button type="button" className="dashboard-text-action import-suggestion-customize" disabled={locked || !status}
                                                                aria-label={`Customize suggested description "${suggestion.suggested}" on ${row.amountDate}`}
                                                                onClick={() => openInlineEdit(row, suggestion.suggested)}>
                                                                Customize
                                                            </button>
                                                            <button type="button" className="dashboard-text-action import-suggestion-dismiss" disabled={locked}
                                                                aria-label={`Dismiss suggested description on ${row.amountDate}`}
                                                                onClick={() => dismissSuggestion(row.sourceRowId)}>
                                                                Dismiss
                                                            </button>
                                                        </span>
                                                    </div>
                                                )}
                                            </>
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
                                            <div className="import-preview-action-group">
                                                {edits.has(row.sourceRowId) && (
                                                    <button
                                                        type="button"
                                                        className="import-action-button import-action-icon"
                                                        disabled={locked || !status}
                                                        title="Restore original extracted transaction"
                                                        aria-label={`Reset changes on ${row.amountDate}`}
                                                        onClick={() => resetRow(row.sourceRowId)}
                                                    >
                                                        <LuRotateCcw aria-hidden="true" />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="import-action-button import-action-edit"
                                                    disabled={locked || !status}
                                                    title="Edit transaction or continue with Save & next"
                                                    aria-label={`Edit ${row.description || 'transaction'} on ${row.amountDate}`}
                                                    onClick={() => setEditing(row)}
                                                >
                                                    <LuPencil aria-hidden="true" />
                                                    <span>Edit</span>
                                                </button>
                                            </div>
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
                    <span className="import-pagination-range">
                        Showing {firstRow + 1}–{Math.min(firstRow + previewSize, filtered.length)} of {filtered.length}
                    </span>
                    <div className="import-pagination-controls">
                        <button type="button" className="dashboard-secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
                        <span>Page {currentPage + 1} of {maxPage + 1}</span>
                        <button type="button" className="dashboard-secondary" disabled={currentPage === maxPage} onClick={() => setPage(currentPage + 1)}>Next</button>
                    </div>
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
                <button type="button" className="dashboard-secondary" disabled={actionsLocked} onClick={onBack}>Back to upload</button>
                {complete && ready.length > 0 && (
                    <button type="button" className="dashboard-primary" disabled={!canImport}
                        onClick={() => { void handleConfirm(); }}>
                        {verifying ? 'Verifying…' : `Import ${ready.length} ${ready.length === 1 ? 'transaction' : 'transactions'}`}
                    </button>
                )}
            </div>
            {editing && (
                <RowEditorDialog
                    row={editing}
                    currency={currency}
                    suggestedDescription={suggestions.get(editing.sourceRowId)?.suggested}
                    similarCount={similarEditableRows(editing.sourceRowId).length}
                    hasNext={Boolean(nextEditableRowAfter(editing.sourceRowId))}
                    onSave={saveEdit}
                    onCancel={() => setEditing(undefined)}
                />
            )}
        </section>
    );
}
