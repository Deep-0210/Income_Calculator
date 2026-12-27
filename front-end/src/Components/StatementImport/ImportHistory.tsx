import { useEffect, useState } from 'react';
import { errorMessage } from '../../Service/Service';
import { listImports } from '../../Service/StatementImport';
import { ImportHistory as ImportHistoryResponse } from '../Types/StatementImport';

interface ImportHistoryProps {
  onOpen: (id: string) => void;
}

export default function ImportHistory({ onOpen }: ImportHistoryProps) {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [history, setHistory] = useState<ImportHistoryResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setHistory(null);

    listImports(page, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setHistory(value);
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });

    return () => controller.abort();
  }, [page, reload]);

  return (
    <section className="dashboard-panel import-panel" aria-labelledby="import-history-heading">
      <div className="import-section-heading">
        <h2 id="import-history-heading">Import history</h2>
      </div>

      {error ? (
        <p role="alert" className="import-warning">
          {error}{' '}
          <button className="dashboard-text-action" onClick={() => setReload(value => value + 1)}>
            Retry
          </button>
        </p>
      ) : !history ? (
        <p role="status">Loading import history…</p>
      ) : !history.imports.length ? (
        <p>No statement imports yet.</p>
      ) : (
        <ul className="import-history">
          {history.imports.map(item => {
            const unfinished = item.pending + item.failed + item.needsReview;
            const statusLabel = item.status === 'completed'
              ? 'Completed'
              : item.status === 'processing'
                ? 'Processing'
                : 'Needs attention';

            return (
              <li key={item.importId}>
                <div>
                  <strong>{item.bankName}{item.currency ? ` (${item.currency})` : ''}</strong>
                  <span>{new Date(item.createdAt).toLocaleString()}</span>
                </div>
                <div>
                  <span
                    className="import-status"
                    data-status={item.status === 'completed' ? 'ready' : 'possible_duplicate'}
                  >
                    {statusLabel}
                  </span>
                  <span>
                    {item.inserted} saved · {item.alreadyImported} already imported · {unfinished} unfinished
                  </span>
                </div>
                <button
                  type="button"
                  className="dashboard-secondary"
                  onClick={() => onOpen(item.importId)}
                >
                  View result
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {history && history.totalPages > 1 && (
        <div className="import-pagination">
          <button
            type="button"
            className="dashboard-secondary"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span>{page} / {history.totalPages}</span>
          <button
            type="button"
            className="dashboard-secondary"
            disabled={page >= history.totalPages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
