import { useEffect, useRef, useState } from 'react';
import { formatMoney, formatSignedMoney, fromMinorUnits, toMinorUnits } from '../Utils/currency';
import { errorMessage } from '../Service/Service';
import { maxRows, previewRows } from '../Service/StatementImport';
import { ImportEnvelope, ParsedStatement, PreviewRow, StatementRow } from './Types/StatementImport';

const previewSize = 10;
const statusLabels: Record<PreviewRow['status'], string> = {
    ready: 'Ready',
    already_imported: 'Already imported',
    possible_duplicate: 'Possible duplicate',
    invalid: 'Invalid',
};

interface ReviewProps {
    statement: ParsedStatement;
    envelope: ImportEnvelope;
    bankName: string;
    refresh: number;
    locked: boolean;
    onBack: () => void;
    onConfirm: (rows: StatementRow[]) => void;
}

export default function StatementImportReview({ statement, envelope, bankName, refresh, locked, onBack, onConfirm }: ReviewProps) {
    const [preview, setPreview] = useState<{ refresh: number; rows: PreviewRow[] }>();
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [page, setPage] = useState(0);
    const heading = useRef<HTMLHeadingElement>(null);
    const { currency } = envelope;

    useEffect(() => { heading.current?.focus(); }, []);

    useEffect(() => {
        const controller = new AbortController();
        setPreview(undefined);
        setError('');
        if (statement.rows.length > maxRows) return;
        previewRows(envelope, statement.rows, controller.signal)
            .then(rows => {
                if (!controller.signal.aborted) setPreview({ refresh, rows });
            })
            .catch(cause => {
                if (!controller.signal.aborted) {
                    const message = cause instanceof Error && cause.message.startsWith('This selection is too large')
                        ? 'This PDF has too much transaction data for one import.'
                        : errorMessage(cause);
                    setError(message);
                }
            });
        return () => controller.abort();
    }, [envelope, statement.rows, refresh, retry]);

    const checked = preview?.refresh === refresh ? preview.rows : undefined;
    const byId = new Map(checked?.map(row => [row.sourceRowId, row.status]));
    const ready = statement.rows.filter(row => byId.get(row.sourceRowId) === 'ready');
    const alreadyImported = statement.rows.filter(row => byId.get(row.sourceRowId) === 'already_imported').length;
    const complete = ready.length + alreadyImported === statement.rows.length;
    const maxPage = Math.max(0, Math.ceil(statement.rows.length / previewSize) - 1);
    const [deposits, withdrawals] = ready.reduce(([credit, debit], row) => {
        const minor = toMinorUnits(row.amount, currency);
        return row.amountType === 'Credit' ? [credit + minor, debit] : [credit, debit + minor];
    }, [0, 0]);
    const amount = (minor: number) => formatMoney(fromMinorUnits(minor, currency), currency, false);
    const checking = !checked && !error && statement.rows.length <= maxRows;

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
                <dl className="import-totals">
                    <div><dt>New transactions</dt><dd>{ready.length}</dd></div>
                    <div><dt>Already imported</dt><dd>{alreadyImported}</dd></div>
                    <div><dt>Deposits</dt><dd>{amount(deposits)}</dd></div>
                    <div><dt>Withdrawals</dt><dd>{amount(withdrawals)}</dd></div>
                    <div><dt>Net</dt><dd>{amount(deposits - withdrawals)}</dd></div>
                </dl>
            )}

            <div className="import-mapping-example" tabIndex={0} role="region" aria-label="Parsed transactions">
                <table aria-label="Parsed transactions">
                    <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Amount</th><th scope="col">Status</th></tr></thead>
                    <tbody>
                        {statement.rows.slice(page * previewSize, (page + 1) * previewSize).map(row => {
                            const status = byId.get(row.sourceRowId);
                            return (
                                <tr key={row.sourceRowId}>
                                    <td>{row.amountDate}</td>
                                    <td>{row.description || '—'}</td>
                                    <td>{formatSignedMoney(row.amountType === 'Debit' ? -row.amount : row.amount, currency, false)}</td>
                                    <td>{status ? statusLabels[status] : '—'}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {maxPage > 0 && (
                <div className="import-actions" aria-label="Preview pages">
                    <button type="button" className="dashboard-secondary" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button>
                    <span>Page {page + 1} of {maxPage + 1}</span>
                    <button type="button" className="dashboard-secondary" disabled={page >= maxPage} onClick={() => setPage(value => value + 1)}>Next</button>
                </div>
            )}

            <div className="import-actions">
                <button type="button" className="dashboard-secondary" disabled={locked} onClick={onBack}>Back to upload</button>
                {complete && ready.length > 0 && (
                    <button type="button" className="dashboard-primary" disabled={locked} onClick={() => onConfirm(ready)}>
                        Import {ready.length} {ready.length === 1 ? 'transaction' : 'transactions'}
                    </button>
                )}
            </div>
        </section>
    );
}
