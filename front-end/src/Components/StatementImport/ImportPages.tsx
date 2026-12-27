import { useEffect, useRef, useState } from 'react';
import type { StatementPdfSession } from '../../Service/PdfStatement';
import type { PagePosition, RecoveredRow, StatementPage, StatementReadProgress } from '../Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../../Utils/currency';
import StatementImportDialog from '../StatementImportDialog';
import { StatementRowForm } from './ImportRowDialogs';
import useSourcePage from './useSourcePage';

const labels = { read: 'Read', 'needs-review': 'Needs review', 'no-transactions': 'No transactions', excluded: 'Excluded' };

export function ReadProgress({ progress }: { progress: StatementReadProgress | null }) {
    const reading = progress?.phase === 'ocr' ? 'Recognizing scan on page' : 'Reading text on page';
    return (
        <div className="import-progress" role="status">
            {progress ? `${reading} ${progress.page} of ${progress.total}` : 'Opening statement…'}
            <progress
                aria-label="Statement reading progress"
                max={progress?.total}
                value={progress ? progress.page - 1 + (progress.fraction ?? 0) : undefined}
            />
        </div>
    );
}

export function SourcePageDialog({ page, pdf, currency = DEFAULT_CURRENCY, onClose, onRecover, onMarkTable }: {
    page: number;
    pdf: StatementPdfSession;
    currency?: CurrencyCode;
    onClose: () => void;
    onRecover?: (row: RecoveredRow) => string | undefined;
    onMarkTable?: () => void;
}) {
    const { canvas, status, toOriginal } = useSourcePage(pdf, page);
    const preview = useRef<HTMLDivElement>(null);
    const [zoomed, setZoomed] = useState(false);
    const [picking, setPicking] = useState(false);
    const [marker, setMarker] = useState<PagePosition>();
    const [position, setPosition] = useState<PagePosition>();
    const [error, setError] = useState('');
    useEffect(() => {
        if (!marker || !position || !preview.current || !canvas.current) return;
        const frame = preview.current;
        frame.scrollTo({
            top: marker.y * canvas.current.clientHeight - frame.clientHeight / 2,
            left: marker.x * canvas.current.clientWidth - frame.clientWidth / 2,
        });
    }, [canvas, marker, position, zoomed]);

    const sourceRowId = position ? `p${page}-m${position.y}-${position.x}` : '';

    return (
        <StatementImportDialog title={`Statement page ${page}`} onCancel={onClose}>
            {status === 'loading' && <p role="status">Opening source page…</p>}
            {status === 'failed' && <p role="alert">This page could not be displayed. Open the original PDF to check it.</p>}
            {picking && <p id="import-pick-line">Select the center of the date on the missing transaction. You can move the marker with the arrow keys.</p>}
            <div ref={preview} className="import-source-page" data-zoomed={zoomed} data-entering-row={Boolean(position)} tabIndex={0}
                aria-label="Scrollable statement preview" hidden={status !== 'ready'}>
                <div className="import-page-image">
                    <canvas ref={canvas} role="img" aria-label={`Original statement page ${page}`} />
                    {marker && (
                        <span className="import-source-marker" aria-hidden="true"
                            style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }} />
                    )}
                    {picking && (
                        <button className="import-pick-surface" type="button" aria-label="Position the missing transaction marker"
                            aria-describedby="import-pick-line" onClick={event => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                if (event.detail) setMarker({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
                                else setMarker(current => current ?? { x: 0.1, y: 0.25 });
                                setError('');
                            }}
                            onKeyDown={event => {
                                const step = event.shiftKey ? 0.05 : 0.005;
                                const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 'x'
                                    : event.key === 'ArrowUp' || event.key === 'ArrowDown' ? 'y' : undefined;
                                if (!axis) return;
                                event.preventDefault();
                                const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -step : step;
                                setMarker(current => {
                                    const point = current ?? { x: 0.1, y: 0.25 };
                                    return { ...point, [axis]: Math.max(0, Math.min(1, point[axis] + delta)) };
                                });
                            }} />
                    )}
                </div>
            </div>
            <div className="import-actions">
                {!position && <button className="dashboard-secondary" type="button" autoFocus onClick={onClose}>Close page</button>}
                {status === 'ready' && <button className="dashboard-secondary" type="button" onClick={() => setZoomed(value => !value)}>
                    {zoomed ? 'Fit page width' : 'Zoom in'}
                </button>}
                {status === 'ready' && onRecover && !picking && !position && (
                    <button className="dashboard-primary" type="button" onClick={() => { setPicking(true); setZoomed(true); }}>
                        Add missing transaction
                    </button>
                )}
                {status === 'ready' && onMarkTable && !picking && !position && (
                    <button className="dashboard-secondary" type="button" onClick={onMarkTable}>Mark table area</button>
                )}
                {picking && (
                    <button className="dashboard-primary" type="button" disabled={!marker} onClick={() => {
                        if (!marker) return;
                        setPosition(toOriginal.current?.(marker));
                        setPicking(false);
                    }}>Use this line</button>
                )}
            </div>
            {position && onRecover && (
                <>
                    <p>Enter the transaction shown at the marked line.</p>
                    <StatementRowForm key={sourceRowId} recover currency={currency}
                        row={{ sourceRowId, amountDate: '', amount: 0, amountType: 'Debit', description: '' }}
                        onCancel={() => { setPosition(undefined); setPicking(true); setError(''); }}
                        onSave={(row, runningPaise) => setError(onRecover({ row, position, runningPaise }) ?? '')} />
                </>
            )}
            {error && <p className="dashboard-field-error" role="alert">{error}</p>}
        </StatementImportDialog>
    );
}

export default function ImportPages({
    pages, reading, progress, locked, reviewedPages, recoveredCounts, onOpenPage, onRetry, onExclude, onMarkReviewed, onCancelReading,
    markedPages, onMarkTable, onRestoreTable,
}: {
    pages: StatementPage[];
    reading: boolean;
    progress: StatementReadProgress | null;
    locked: boolean;
    reviewedPages: ReadonlySet<number>;
    recoveredCounts: ReadonlyMap<number, number>;
    onOpenPage: (page: number) => void;
    onRetry: (page: number, rotate: boolean) => void;
    onExclude: (page: number, excluded: boolean) => void;
    onMarkReviewed: (page: number, reviewed: boolean) => void;
    onCancelReading: () => void;
    markedPages: ReadonlySet<number>;
    onMarkTable?: (page: number) => void;
    onRestoreTable: (page: number) => void;
}) {
    const pending = pages.filter(page => page.status === 'needs-review').length;
    const excluded = pages.filter(page => page.status === 'excluded').length;
    return (
        <section className="dashboard-panel import-panel" aria-labelledby="statement-pages-title">
            <h2 id="statement-pages-title">Statement pages</h2>
            {pending > 0 && (
                <p className="import-warning">Mark the table area, retry reading, recover missing rows, or exclude each page that needs review.</p>
            )}
            {reading && (
                <div>
                    <ReadProgress progress={progress} />
                    <button className="dashboard-secondary" type="button" onClick={onCancelReading}>Cancel reading</button>
                </div>
            )}
            <details open={pending > 0 || excluded > 0 || reading || undefined}>
                <summary>{pages.length} {pages.length === 1 ? 'page' : 'pages'} · {pending} need review · {excluded} excluded</summary>
                <ul className="import-page-list">
                    {pages.map(({ page, status, source }) => (
                        <li key={page}>
                            <div>
                                <strong>Page {page}</strong>{' '}
                                <span className="import-status" data-status={status === 'read' ? 'ready' : 'possible_duplicate'}>
                                    {status !== 'excluded' && reviewedPages.has(page) ? 'Reviewed manually' : labels[status]}
                                </span>
                                <small>{source === 'native' ? 'Selectable text' : source === 'mixed' ? 'Text and scan' : 'Scan'}</small>
                                {status !== 'excluded' && recoveredCounts.has(page) && <small>{recoveredCounts.get(page)} recovered</small>}
                                {status !== 'excluded' && markedPages.has(page) && <small>Using marked table area</small>}
                            </div>
                            <div className="import-actions" aria-label={`Page ${page} actions`}>
                                <button className="dashboard-text-action" type="button" disabled={locked || reading}
                                    onClick={() => onOpenPage(page)}>Open source page</button>
                                {status !== 'excluded' && onMarkTable && (
                                    <button className="dashboard-text-action" type="button" disabled={locked || reading}
                                        onClick={() => onMarkTable(page)}>{markedPages.has(page) ? 'Change table area' : 'Mark table area'}</button>
                                )}
                                {status !== 'excluded' && markedPages.has(page) && (
                                    <button className="dashboard-text-action" type="button" disabled={locked || reading}
                                        onClick={() => onRestoreTable(page)}>Use automatic extraction</button>
                                )}
                                {status !== 'excluded' && (source !== 'native' || status === 'needs-review') && (
                                    <>
                                        <button className="dashboard-text-action" type="button" disabled={locked || reading}
                                            onClick={() => onRetry(page, false)}>Retry page</button>
                                        <button className="dashboard-text-action" type="button" disabled={locked || reading}
                                            onClick={() => onRetry(page, true)}>Rotate and retry</button>
                                    </>
                                )}
                                <label className="import-check">
                                    <input type="checkbox" checked={status === 'excluded'} disabled={locked || reading}
                                        onChange={event => onExclude(page, event.target.checked)} /> Exclude page {page}
                                </label>
                                {status !== 'excluded' && recoveredCounts.has(page) && (
                                    <label className="import-check">
                                        <input type="checkbox" checked={reviewedPages.has(page)} disabled={locked || reading}
                                            onChange={event => onMarkReviewed(page, event.target.checked)} /> I checked all transactions on page {page}
                                    </label>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            </details>
        </section>
    );
}
