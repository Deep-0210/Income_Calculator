import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { LuCheck } from 'react-icons/lu';
import { describeSavedMapping } from '../../Service/StatementParsers/SavedMapping';
import { DEFAULT_CURRENCY } from '../../Utils/currency';
import { inr } from '../StatementImportReview';
import { ImportResult, SavedBankMapping, SavedMappingPayload, StatementRow } from '../Types/StatementImport';

export interface ResultMappingAction {
  bankId: string;
  payload: SavedMappingPayload;
  matchedMappingId?: string;
  matchedSignature?: string;
  modified: boolean;
  savedMapping?: SavedBankMapping;
  busy: boolean;
  error: string;
  statusMessage: string;
}

interface ImportResultProps {
  result: ImportResult;
  excluded?: number;
  retrying: boolean;
  mappingAction?: ResultMappingAction | null;
  onSaveMapping?: () => void;
  onReplaceMapping?: (mappingId: string) => void;
  onDeleteMapping?: (mappingId: string) => void;
  onRetry: () => void;
  onReview: (rows: StatementRow[]) => void;
  onNew: () => void;
}

export default function ImportResultView({
  result,
  excluded,
  retrying,
  mappingAction,
  onSaveMapping,
  onReplaceMapping,
  onDeleteMapping,
  onRetry,
  onReview,
  onNew,
}: ImportResultProps) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [result.status, result.importId]);

  const { summary } = result;
  const reviewRows = result.rows.flatMap(row => (row.status === 'needs_review' && row.input ? [row.input] : []));
  const unresolvedRows = result.rows.filter(row => row.status === 'failed' || row.status === 'needs_review');

  const currency = result.currency ?? DEFAULT_CURRENCY;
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

  const activeMapping = result.status === 'completed' && mappingAction && mappingAction.bankId === result.bankId
    ? mappingAction
    : null;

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
        <div><dt>Bank account</dt><dd>{result.bankName} ({currency})</dd></div>
        <div><dt>Imported</dt><dd>{summary.inserted}</dd></div>
        <div><dt>Already imported</dt><dd>{summary.alreadyImported}</dd></div>
        {result.status !== 'completed' && <div><dt>Unfinished</dt><dd>{summary.pending}</dd></div>}
        <div><dt>Failed</dt><dd>{summary.failed}</dd></div>
        {summary.needsReview > 0 && <div><dt>Needs review</dt><dd>{summary.needsReview}</dd></div>}
        {excluded !== undefined && <div><dt>Excluded before import</dt><dd>{excluded}</dd></div>}
        <div><dt>Income added</dt><dd>{inr(summary.incomeAdded, currency)}</dd></div>
        <div><dt>Expenses added</dt><dd>{inr(summary.expensesAdded, currency)}</dd></div>
        <div><dt>Net added</dt><dd>{inr(summary.netAdded, currency)}</dd></div>
      </dl>

      {activeMapping && (
        <div className="import-saved-mapping-card">
          <h3>Reusable column mapping</h3>
          <p>{describeSavedMapping(activeMapping.savedMapping ?? activeMapping.payload)}</p>
          {activeMapping.statusMessage && (
            <p className="import-saved-notice" role="status">{activeMapping.statusMessage}</p>
          )}
          {activeMapping.error && (
            <p className="import-warning" role="alert">{activeMapping.error}</p>
          )}
          <div className="import-actions">
            {activeMapping.savedMapping ? (
              onDeleteMapping && (
                <button
                  type="button"
                  className="dashboard-secondary"
                  disabled={activeMapping.busy}
                  onClick={() => onDeleteMapping(activeMapping.savedMapping!._id)}
                >
                  {activeMapping.busy ? 'Removing…' : 'Delete saved mapping'}
                </button>
              )
            ) : activeMapping.matchedMappingId && activeMapping.modified ? (
              <>
                {onReplaceMapping && (
                  <button
                    type="button"
                    className="dashboard-secondary"
                    disabled={activeMapping.busy}
                    onClick={() => onReplaceMapping(activeMapping.matchedMappingId!)}
                  >
                    {activeMapping.busy ? 'Saving…' : 'Replace saved mapping'}
                  </button>
                )}
                {onSaveMapping && (
                  <button
                    type="button"
                    className="dashboard-secondary"
                    disabled={activeMapping.busy}
                    onClick={onSaveMapping}
                  >
                    Save mapping for this bank
                  </button>
                )}
                {onDeleteMapping && (
                  <button
                    type="button"
                    className="dashboard-text-action"
                    disabled={activeMapping.busy}
                    onClick={() => onDeleteMapping(activeMapping.matchedMappingId!)}
                  >
                    Delete saved mapping
                  </button>
                )}
              </>
            ) : activeMapping.matchedMappingId ? (
              <>
                <span>Applied your saved mapping for this bank.</span>
                {onDeleteMapping && (
                  <button
                    type="button"
                    className="dashboard-text-action"
                    disabled={activeMapping.busy}
                    onClick={() => onDeleteMapping(activeMapping.matchedMappingId!)}
                  >
                    {activeMapping.busy ? 'Removing…' : 'Delete saved mapping'}
                  </button>
                )}
              </>
            ) : (
              onSaveMapping && (
                <button
                  type="button"
                  className="dashboard-secondary"
                  disabled={activeMapping.busy}
                  onClick={onSaveMapping}
                >
                  {activeMapping.busy ? 'Saving…' : 'Save mapping for this bank'}
                </button>
              )
            )}
          </div>
        </div>
      )}

      {unresolvedRows.length > 0 && (
        <details className="import-warning" open>
          <summary>Rows needing attention</summary>
          <ul className="import-matches">
            {unresolvedRows.map(row => (
              <li key={row.sourceRowId}>
                <strong>{row.input?.description || row.sourceRowId}</strong>
                <span>
                  {row.input && `${row.input.amountDate} · ${inr(row.input.amount, currency)} · `}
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
