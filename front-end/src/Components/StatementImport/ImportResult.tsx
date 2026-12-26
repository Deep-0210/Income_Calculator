import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { LuCheck } from 'react-icons/lu';
import { inr } from '../StatementImportReview';
import { ImportResult, StatementRow } from '../Types/StatementImport';

interface ImportResultProps {
  result: ImportResult;
  excluded?: number;
  retrying: boolean;
  onRetry: () => void;
  onReview: (rows: StatementRow[]) => void;
  onNew: () => void;
}

export default function ImportResultView({ result, excluded, retrying, onRetry, onReview, onNew }: ImportResultProps) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [result.status, result.importId]);

  const { summary } = result;
  const reviewRows = result.rows.flatMap(row => (row.status === 'needs_review' && row.input ? [row.input] : []));
  const unresolvedRows = result.rows.filter(row => row.status === 'failed' || row.status === 'needs_review');

  const from = [summary.from, result.statementFrom].filter((date): date is string => Boolean(date)).sort()[0];
  const to = [summary.to, result.statementTo].filter((date): date is string => Boolean(date)).sort().at(-1);
  const params = new URLSearchParams({ bankId: result.bankId });
  if (from && to) {
    params.set('from', from);
    params.set('to', to);
  }

  const title = result.status === 'completed'
    ? 'Import complete'
    : result.status === 'processing'
      ? 'Importing transactions…'
      : 'Import needs attention';

  return (
    <section className="dashboard-panel import-panel import-result" aria-labelledby="import-result-heading">
      <div className="import-section-heading">
        <div>
          <h2 id="import-result-heading" tabIndex={-1} ref={heading}>{title}</h2>
          <p>{result.bankName}</p>
        </div>
        {result.status === 'completed' && (
          <span className="import-status" data-status="ready">
            <LuCheck aria-hidden="true" /> Saved
          </span>
        )}
      </div>

      <dl className="import-totals" aria-live="polite">
        <div><dt>Imported</dt><dd>{summary.inserted}</dd></div>
        <div><dt>Already imported</dt><dd>{summary.alreadyImported}</dd></div>
        {result.status !== 'completed' && <div><dt>Unfinished</dt><dd>{summary.pending}</dd></div>}
        <div><dt>Failed</dt><dd>{summary.failed}</dd></div>
        {summary.needsReview > 0 && <div><dt>Needs review</dt><dd>{summary.needsReview}</dd></div>}
        {excluded !== undefined && <div><dt>Excluded before import</dt><dd>{excluded}</dd></div>}
        <div><dt>Income added</dt><dd>{inr(summary.incomeAdded)}</dd></div>
        <div><dt>Expenses added</dt><dd>{inr(summary.expensesAdded)}</dd></div>
        <div><dt>Net added</dt><dd>{inr(summary.netAdded)}</dd></div>
      </dl>

      {unresolvedRows.length > 0 && (
        <details className="import-warning" open>
          <summary>Rows needing attention</summary>
          <ul className="import-matches">
            {unresolvedRows.map(row => (
              <li key={row.sourceRowId}>
                <strong>{row.input?.description || row.sourceRowId}</strong>
                <span>
                  {row.input && `${row.input.amountDate} · ${inr(row.input.amount)} · `}
                  {row.status === 'needs_review'
                    ? 'Matching transactions changed.'
                    : 'This write could not be confirmed.'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="import-actions">
        {result.status !== 'processing' && (
          <button type="button" className="dashboard-secondary" disabled={retrying} onClick={onNew}>
            Import another statement
          </button>
        )}
        {reviewRows.length > 0 && (
          <button type="button" className="dashboard-secondary" disabled={retrying} onClick={() => onReview(reviewRows)}>
            Review affected rows
          </button>
        )}
        {result.retryable && (
          <button type="button" className="dashboard-primary" disabled={retrying} onClick={onRetry}>
            {retrying ? 'Retrying…' : 'Retry unfinished rows'}
          </button>
        )}
        <Link className={result.retryable ? 'dashboard-secondary' : 'dashboard-primary'} to={`/dashboard?${params}`}>
          View transactions
        </Link>
      </div>
    </section>
  );
}
