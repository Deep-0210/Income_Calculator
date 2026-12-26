import { FormEvent, useEffect, useRef, useState } from 'react';
import { LuCheck, LuCircleAlert, LuSearch } from 'react-icons/lu';
import { errorMessage } from '../Service/Service';
import { maxRows, previewRows } from '../Service/StatementImport';
import StatementImportDialog from './StatementImportDialog';
import { ConfirmedRow, ImportEnvelope, ParsedStatement, PreviewRow, StatementRow } from './Types/StatementImport';

const statusNames = { ready: 'Ready', possible_duplicate: 'Possible duplicate', already_imported: 'Already imported', invalid: 'Invalid' };
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const inr = (amount: number) => currency.format(amount);

function totalRows(rows: StatementRow[]) {
    const [income, expense] = rows.reduce(([credit, debit], row) => {
        const amount = Math.round(row.amount * 100);
        return row.amountType === 'Credit' ? [credit + amount, debit] : [credit, debit + amount];
    }, [0, 0]);
    return { income: income / 100, expense: expense / 100, net: (income - expense) / 100 };
}

function previewError(error: unknown) {
    if (error instanceof Error && error.message.startsWith('This selection is too large')) return error.message;
    return errorMessage(error);
}

function RowEditor({ row, onSave, onCancel }: { row: StatementRow; onSave: (row: StatementRow) => void; onCancel: () => void }) {
    const [error, setError] = useState('');
    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const amountText = String(data.get('amount') ?? '');
        const amount = Number(amountText);
        const description = String(data.get('description') ?? '').trim();
        const reference = String(data.get('reference') ?? '').trim();
        if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amountText) || amount < 0.01 || amount > 1_000_000_000) {
            setError('Enter a positive amount with up to two decimal places.');
            event.currentTarget.querySelector<HTMLInputElement>('#import-edit-amount')?.focus();
            return;
        }
        if (description.length > 500 || reference.length > 128) {
            setError('Use up to 500 characters for the description and 128 for the reference.');
            return;
        }
        onSave({
            ...row, amountDate: String(data.get('date')), amount, description, reference: reference || undefined,
            amountType: data.get('direction') === 'Credit' ? 'Credit' : 'Debit',
        });
    }
    return (
        <StatementImportDialog title="Edit transaction" onCancel={onCancel}>
            <form className="import-form" onSubmit={submit}>
                <div className="import-edit-grid">
                    <div className="dashboard-field"><label htmlFor="import-edit-date">Date</label>
                        <input id="import-edit-date" name="date" className="dashboard-input" type="date" min="1900-01-01" max="9999-12-31" defaultValue={row.amountDate} required autoFocus /></div>
                    <div className="dashboard-field"><label htmlFor="import-edit-type">Type</label>
                        <select id="import-edit-type" name="direction" className="dashboard-input" defaultValue={row.amountType}><option value="Credit">Income</option><option value="Debit">Expense</option></select></div>
                </div>
                <div className="dashboard-field"><label htmlFor="import-edit-description">Description</label>
                    <textarea id="import-edit-description" name="description" className="dashboard-input" maxLength={500} defaultValue={row.description} /></div>
                <div className="import-edit-grid">
                    <div className="dashboard-field"><label htmlFor="import-edit-amount">Amount (INR)</label>
                        <input id="import-edit-amount" name="amount" className="dashboard-input" inputMode="decimal" defaultValue={row.amount || ''} required /></div>
                    <div className="dashboard-field"><label htmlFor="import-edit-reference">Reference (optional)</label>
                        <input id="import-edit-reference" name="reference" className="dashboard-input" maxLength={128} defaultValue={row.reference} /></div>
                </div>
                {error && <p role="alert" className="dashboard-field-error">{error}</p>}
                <div className="dashboard-delete-actions"><button className="dashboard-secondary" type="button" onClick={onCancel}>Cancel</button>
                    <button className="dashboard-primary" type="submit">Save row</button></div>
            </form>
        </StatementImportDialog>
    );
}

interface ReviewProps {
    statement: ParsedStatement;
    envelope: ImportEnvelope;
    bankName: string;
    refresh: number;
    locked: boolean;
    onConfirm: (rows: ConfirmedRow[], excluded: number) => void;
    onBack: () => void;
    onCancel: () => void;
}

export default function StatementImportReview({ statement, envelope, bankName, refresh, locked, onConfirm, onBack, onCancel }: ReviewProps) {
    const [rows, setRows] = useState(statement.rows);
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
    const [edit, setEdit] = useState<StatementRow | null>(null);
    const [duplicate, setDuplicate] = useState<PreviewRow | null>(null);
    const [confirm, setConfirm] = useState(false);
    const [reviewedDiscrepancy, setReviewedDiscrepancy] = useState(false);
    const [confirmedCurrency, setConfirmedCurrency] = useState(statement.detectedCurrency === 'INR');
    const heading = useRef<HTMLHeadingElement>(null);
    const lastVerifiedRows = useRef<StatementRow[]>([]);
    const lastRefresh = useRef(-1);

    useEffect(() => { heading.current?.focus(); }, []);
    useEffect(() => {
        const controller = new AbortController();
        setPreviewing(true);
        setError('');
        const changed = lastRefresh.current === refresh
            ? rows.filter(row => !lastVerifiedRows.current.includes(row))
            : rows;
        const timer = window.setTimeout(() => {
            previewRows(envelope, changed, controller.signal).then(results => {
                if (controller.signal.aborted) return;
                const previous = reviewed.current;
                const next = new Map(previous);
                for (const result of results) next.set(result.sourceRowId, result);
                setSelected(current => {
                    const selection = new Set(current);
                    for (const result of results) {
                        const before = previous.get(result.sourceRowId);
                        if (result.status === 'ready') {
                            if (before?.status !== 'ready' && selection.size < maxRows) selection.add(result.sourceRowId);
                        } else if (result.status !== 'possible_duplicate' || before?.matchHash !== result.matchHash) {
                            selection.delete(result.sourceRowId);
                        }
                    }
                    return selection;
                });
                setAcknowledged(current => {
                    const nextAcks = new Map(current);
                    for (const result of results) if (nextAcks.get(result.sourceRowId) !== result.matchHash) nextAcks.delete(result.sourceRowId);
                    return nextAcks;
                });
                reviewed.current = next;
                lastVerifiedRows.current = rows;
                lastRefresh.current = refresh;
                setPreview(next);
            }).catch(cause => {
                if (!controller.signal.aborted) setError(previewError(cause));
            }).finally(() => {
                if (!controller.signal.aborted) setPreviewing(false);
            });
        }, lastVerifiedRows.current.length ? 275 : 0);
        return () => { controller.abort(); window.clearTimeout(timer); };
    }, [envelope, rows, refresh, retry]);

    const term = search.trim().toLowerCase();
    const filtered = rows.filter(row => (filter === 'all' || preview.get(row.sourceRowId)?.status === filter)
        && (!term || `${row.description} ${row.reference ?? ''}`.toLowerCase().includes(term)));
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const shownPage = Math.min(page, totalPages);
    const visible = filtered.slice((shownPage - 1) * pageSize, shownPage * pageSize);
    const selectedRows = rows.filter(row => selected.has(row.sourceRowId));
    const totals = totalRows(selectedRows);
    const possibleDuplicates = Array.from(preview.values()).filter(row => row.status === 'possible_duplicate').length;
    const unreadable = statement.issues.filter(issue => issue.sourceRowId && !rows.some(row => row.sourceRowId === issue.sourceRowId));
    const excluded = rows.length - selectedRows.length + unreadable.length;
    const needsAcknowledgment = !statement.reconciled;
    const idInBank = /(?:ending\s+(?:in\s+)?|\baccount\s+|[x*]{2,}\s*)(\d{4})\b/i.exec(bankName)?.[1];
    const bankMismatch = Boolean(statement.maskedAccountHint && idInBank && statement.maskedAccountHint !== idInBank);
    const canConfirm = !locked && !previewing && !error && selectedRows.length > 0 && selectedRows.length <= maxRows
        && confirmedCurrency && (!(needsAcknowledgment || bankMismatch) || reviewedDiscrepancy)
        && selectedRows.every(row => {
            const result = preview.get(row.sourceRowId);
            return result?.status === 'ready' || result?.status === 'possible_duplicate' && acknowledged.get(row.sourceRowId) === result.matchHash;
        });
    const statementTotals = [
        ['Opening balance', statement.openingBalancePaise],
        ['Deposits', statement.declaredCreditPaise],
        ['Withdrawals', statement.declaredDebitPaise],
        ['Closing balance', statement.closingBalancePaise],
    ] as const;

    function toggle(id: string, checked: boolean) {
        setSelected(current => {
            const next = new Set(current);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    function confirmSelection() {
        if (!canConfirm) return;
        setConfirm(false);
        onConfirm(selectedRows.map(row => {
            const hash = acknowledged.get(row.sourceRowId);
            return hash ? { ...row, allowPossibleDuplicate: true, acknowledgedMatchHash: hash } : row;
        }), excluded);
    }

    return (
        <section className="dashboard-panel import-panel" aria-labelledby="import-review-heading">
            <div className="import-section-heading">
                <div><h2 id="import-review-heading" tabIndex={-1} ref={heading}>Review transactions</h2>
                    <p>{bankName} · {rows.length} transactions found{statement.statementFrom && ` · ${statement.statementFrom} to ${statement.statementTo}`}{statement.maskedAccountHint && ` · Account ending ${statement.maskedAccountHint}`}</p></div>
                {statement.reconciled && !bankMismatch ? <span className="import-status" data-status="ready"><LuCheck aria-hidden="true" />
                    {statement.parserId === 'hdfc-text' ? 'Statement totals reconciled' : 'Running balances reconciled'}</span>
                    : <span className="import-status" data-status="possible_duplicate"><LuCircleAlert aria-hidden="true" /> Review required</span>}
            </div>
            {statement.detectedCurrency ? <p>Currency: INR</p> : <label className="import-check"><input type="checkbox" checked={confirmedCurrency} disabled={locked}
                onChange={event => setConfirmedCurrency(event.target.checked)} /> This statement uses INR</label>}
            {statementTotals.some(([, value]) => value !== undefined) && <details className="import-source-totals">
                <summary>Statement totals</summary>
                <dl className="import-totals">{statementTotals.map(([label, value]) => value === undefined ? null : <div key={label}><dt>{label}</dt><dd>{inr(value / 100)}</dd></div>)}</dl>
            </details>}
            {(needsAcknowledgment || bankMismatch) && <div className="import-warning">
                <details open={statement.issues.length > 0}>
                    <summary>Rows and statement totals needing review</summary>
                    {bankMismatch && <p>The selected bank label and the statement’s account ending differ.</p>}
                    <ul>{statement.issues.map((issue, index) => <li key={index}>Page {issue.page}{issue.sourceRowId ? ` · ${issue.sourceRowId}` : ''}: {issue.message}
                        {issue.sourceExcerpt && <span className="import-excerpt">{issue.sourceExcerpt}</span>}</li>)}</ul>
                </details>
                <label className="import-check"><input type="checkbox" checked={reviewedDiscrepancy} disabled={locked}
                    onChange={event => setReviewedDiscrepancy(event.target.checked)} /> I have reviewed the discrepancy</label>
            </div>}
            <div className="import-metrics" aria-label="Selected transactions summary">
                <div><span>Selected</span><strong>{selectedRows.length} / {rows.length}</strong></div>
                <div><span>Income</span><strong>{inr(totals.income)}</strong></div>
                <div><span>Expenses</span><strong>{inr(totals.expense)}</strong></div>
                <div><span>Net</span><strong>{inr(totals.net)}</strong></div>
            </div>
            <div className="import-review-controls">
                <div className="dashboard-field"><label htmlFor="import-status-filter">Status</label>
                    <select id="import-status-filter" className="dashboard-input" value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }}>
                        <option value="all">All</option><option value="ready">Ready</option><option value="possible_duplicate">Possible duplicates</option>
                        <option value="already_imported">Already imported</option><option value="invalid">Invalid</option>
                    </select></div>
                <div className="dashboard-field"><label htmlFor="import-search"><LuSearch aria-hidden="true" /> Search</label>
                    <input id="import-search" type="search" className="dashboard-input" placeholder="Description or reference" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></div>
                <div className="import-actions">
                    <button type="button" className="dashboard-secondary" disabled={locked || previewing || !!error}
                        onClick={() => setSelected(new Set(rows.filter(row => preview.get(row.sourceRowId)?.status === 'ready').slice(0, maxRows).map(row => row.sourceRowId)))}>Select ready rows</button>
                    <button type="button" className="dashboard-secondary" disabled={locked || !selected.size} onClick={() => setSelected(new Set())}>Deselect all</button>
                </div>
            </div>
            {previewing && <p role="status" className="import-progress">Checking transactions and duplicates…</p>}
            {error && <div role="alert" className="import-warning">{error} <button type="button" className="dashboard-text-action" onClick={() => setRetry(value => value + 1)}>Retry preview</button></div>}
            {rows.length > maxRows && <p className="import-warning">This statement has {rows.length} transactions. Select up to {maxRows} per import. Open the same statement again to import additional rows.</p>}
            {selectedRows.length > maxRows && <p className="import-warning" role="alert">Deselect {selectedRows.length - maxRows} transactions to continue.</p>}
            {!visible.length ? <p>No rows match these filters.</p> : (
                <table className="import-table" aria-label="Statement transactions">
                    <thead><tr><th scope="col">Select</th><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Type</th>
                        <th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
                    <tbody>{visible.map(row => {
                        const result = preview.get(row.sourceRowId);
                        const status = result?.status;
                        const label = row.description || row.sourceRowId;
                        const canSelect = status === 'ready' || status === 'possible_duplicate' && acknowledged.get(row.sourceRowId) === result?.matchHash;
                        return <tr key={row.sourceRowId}>
                            <td className="import-row-select"><input type="checkbox" aria-label={`Select ${label} (${row.sourceRowId})`}
                                checked={selected.has(row.sourceRowId)} disabled={locked || previewing || !!error || !canSelect}
                                onChange={event => toggle(row.sourceRowId, event.target.checked)} /></td>
                            <td className="import-row-date">{row.amountDate || 'Date unreadable'}</td>
                            <td className="import-row-description"><strong>{row.description || 'No description'}</strong>{row.reference && <small>{row.reference}</small>}</td>
                            <td className="import-row-kind">{row.amountType === 'Credit' ? 'Income' : 'Expense'}</td>
                            <td className="import-row-amount dashboard-transaction-amount" data-type={row.amountType === 'Credit' ? 'income' : 'expense'}>{row.amountType === 'Credit' ? '+' : '−'}{inr(row.amount)}</td>
                            <td className="import-row-status"><span className="import-status" data-status={status}>{status ? statusNames[status] : 'Checking'}</span>
                                {result?.issues.map(issue => <small key={issue.field}>{issue.message}</small>)}</td>
                            <td className="import-row-actions">
                                {status !== 'already_imported' && <button type="button" aria-label={`Edit ${label} (${row.sourceRowId})`} className="dashboard-text-action" disabled={locked} onClick={() => setEdit(row)}>Edit</button>}
                                {result?.status === 'possible_duplicate' && <button type="button" className="dashboard-text-action" disabled={locked || previewing || !!error} onClick={() => setDuplicate(result)}>Review duplicate</button>}
                            </td>
                        </tr>;
                    })}</tbody>
                </table>
            )}
            {(filtered.length > 25 || pageSize !== 25) && <div className="import-pagination">
                <label htmlFor="import-page-size">Rows per page</label>
                <select id="import-page-size" className="dashboard-input" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}>
                    <option value={25}>25</option><option value={50}>50</option><option value={100}>100</option>
                </select>
                <button type="button" className="dashboard-secondary" onClick={() => setPage(shownPage - 1)} disabled={shownPage <= 1}>Previous</button>
                <span>{shownPage} / {totalPages}</span>
                <button type="button" className="dashboard-secondary" onClick={() => setPage(shownPage + 1)} disabled={shownPage >= totalPages}>Next</button>
            </div>}
            <div className="import-footer">
                <p>{excluded} excluded · {possibleDuplicates} possible {possibleDuplicates === 1 ? 'duplicate' : 'duplicates'}</p>
                <div className="import-actions">
                    <button type="button" className="dashboard-secondary" disabled={locked} onClick={onBack}>Back to upload</button>
                    <button type="button" className="dashboard-secondary" disabled={locked} onClick={onCancel}>Cancel</button>
                    <button type="button" className="dashboard-primary" disabled={!canConfirm} onClick={() => setConfirm(true)}>
                        Import {selectedRows.length} {selectedRows.length === 1 ? 'transaction' : 'transactions'}
                    </button>
                </div>
            </div>
            {edit && <RowEditor row={edit} onCancel={() => setEdit(null)} onSave={updated => {
                setPreviewing(true);
                setRows(current => current.map(row => row.sourceRowId === updated.sourceRowId ? updated : row));
                setEdit(null);
            }} />}
            {duplicate && <StatementImportDialog title="Review possible duplicate" onCancel={() => setDuplicate(null)}>
                <p>Keeping this row creates an additional transaction. Compare it with the existing records first.</p>
                {duplicate.matchCount !== undefined && duplicate.matchCount > duplicate.matches.length && <p>Showing {duplicate.matches.length} of {duplicate.matchCount} matching transactions.</p>}
                <ul className="import-matches">{duplicate.matches.map(match => <li key={match.transactionId}>
                    <strong>{match.description || 'No description'}</strong><span>{match.amountDate} · {inr(match.amount)}</span>{match.reference && <small>{match.reference}</small>}
                </li>)}</ul>
                <div className="dashboard-delete-actions">
                    <button type="button" className="dashboard-secondary" autoFocus onClick={() => setDuplicate(null)}>Cancel</button>
                    <button type="button" className="dashboard-secondary" onClick={() => { toggle(duplicate.sourceRowId, false); setDuplicate(null); }}>Exclude row</button>
                    <button type="button" className="dashboard-primary" onClick={() => {
                        if (duplicate.matchHash) setAcknowledged(current => new Map(current).set(duplicate.sourceRowId, duplicate.matchHash!));
                        toggle(duplicate.sourceRowId, true);
                        setDuplicate(null);
                    }}>Keep both</button>
                </div>
            </StatementImportDialog>}
            {confirm && <StatementImportDialog title="Confirm bank statement import" onCancel={() => setConfirm(false)}>
                <p>{bankName}</p>
                <dl className="import-totals">
                    <div><dt>Selected transactions</dt><dd>{selectedRows.length}</dd></div><div><dt>Income</dt><dd>{inr(totals.income)}</dd></div>
                    <div><dt>Expenses</dt><dd>{inr(totals.expense)}</dd></div><div><dt>Net</dt><dd>{inr(totals.net)}</dd></div><div><dt>Excluded from this import</dt><dd>{excluded}</dd></div>
                </dl>
                <div className="dashboard-delete-actions">
                    <button type="button" className="dashboard-secondary" autoFocus onClick={() => setConfirm(false)}>Cancel</button>
                    <button type="button" className="dashboard-primary" disabled={!canConfirm} onClick={confirmSelection}>Confirm import</button>
                </div>
            </StatementImportDialog>}
        </section>
    );
}
