import { useState } from 'react';
import type { StatementPdfSession } from '../../Service/PdfStatement';
import { displayPosition, pageBounds, PageBounds, sameSourceLine } from '../../Service/StatementPageGeometry';
import type { MarkedTableArea } from '../../Service/StatementParsers/GenericStatementLayout';
import StatementImportDialog from '../StatementImportDialog';
import type { PagePosition, StatementPage } from '../Types/StatementImport';
import useSourcePage from './useSourcePage';

export default function MarkTableDialog({ page, totalPages, pdf, initial, onApply, onClose }: {
    page: StatementPage;
    totalPages?: number;
    pdf: StatementPdfSession;
    initial?: MarkedTableArea;
    onApply: (area: MarkedTableArea) => string | undefined;
    onClose: () => void;
}) {
    const { canvas, status, toOriginal } = useSourcePage(pdf, page.page);
    function displayPoint(point: PagePosition) {
        const projected = displayPosition(point, page.rotation);
        return { x: projected.x / 10_000, y: projected.y / 10_000 };
    }
    const [zoomed, setZoomed] = useState(false);
    const [corners, setCorners] = useState<PagePosition[]>(() => initial ? [
        displayPoint({ x: initial.bounds.left, y: initial.bounds.top }),
        displayPoint({ x: initial.bounds.right, y: initial.bounds.bottom }),
    ] : []);
    const [cursor, setCursor] = useState<PagePosition>();
    const [area, setArea] = useState<PageBounds>();
    const [headers, setHeaders] = useState<ReturnType<StatementPdfSession['tableHeaders']>>([]);
    const [header, setHeader] = useState('');
    const [allPages, setAllPages] = useState(() => Boolean(initial?.allPages ?? ((totalPages ?? 1) > 1)));
    const [error, setError] = useState('');
    const rectangle = corners.length === 2 ? pageBounds(corners[0], corners[1]) : undefined;
    const point = cursor ?? corners[0];
    const activeHeader = header !== '' && header !== 'none' ? headers[Number(header)] : undefined;
    const headerHeight = activeHeader ? displayPoint(activeHeader.position).y : undefined;

    function setCorner(position: PagePosition) {
        setCorners(current => current.length === 1 ? [...current, position] : [position]);
        setCursor(undefined);
        setError('');
    }

    function chooseHeader() {
        const convert = toOriginal.current;
        if (!convert || !rectangle) return;
        const bounds = pageBounds(convert(corners[0]), convert(corners[1]));
        if (bounds.right - bounds.left < 150 || bounds.bottom - bounds.top < 100) {
            setError('Mark a larger area that contains the table columns and transaction rows.');
            return;
        }
        try {
            const options = pdf.tableHeaders(page.page, bounds);
            const previous = initial?.header;
            const index = previous ? options.findIndex(option => sameSourceLine(previous, option.position, page.rotation)) : -1;
            setHeaders(options);
            setArea(bounds);
            setHeader(index >= 0 ? String(index) : !options.length || initial?.header === null ? 'none' : '');
            setError('');
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'This area could not be read.');
        }
    }

    return (
        <StatementImportDialog title={`Mark table on page ${page.page}`} onCancel={onClose}>
            {status === 'loading' && <p role="status">Opening source page…</p>}
            {status === 'failed' && <p role="alert">This page could not be displayed.</p>}
            {status === 'ready' && !area && (
                <p id="mark-table-help">Select two opposite corners around the transaction table, including its header.
                    Use the arrow keys and Enter to place corners with the keyboard.</p>
            )}
            <div className="import-source-page" data-zoomed={zoomed} tabIndex={0}
                aria-label="Scrollable statement preview" hidden={status !== 'ready'}>
                <div className="import-page-image">
                    <canvas ref={canvas} role="img" aria-label={`Original statement page ${page.page}`} />
                    {rectangle && <span className="import-table-rectangle" aria-hidden="true" style={{
                        left: `${rectangle.left * 100}%`, top: `${rectangle.top * 100}%`,
                        width: `${(rectangle.right - rectangle.left) * 100}%`, height: `${(rectangle.bottom - rectangle.top) * 100}%`,
                    }} />}
                    {headerHeight !== undefined && rectangle && (
                        <span className="import-table-header-line" aria-hidden="true" style={{
                            left: `${rectangle.left * 100}%`, width: `${(rectangle.right - rectangle.left) * 100}%`,
                            top: `${headerHeight * 100}%`,
                        }} />
                    )}
                    {!area && point && (!rectangle || cursor) && <span className="import-source-marker" aria-hidden="true"
                        style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />}
                    {!area && status === 'ready' && (
                        <button type="button" className="import-pick-surface" aria-label="Select table corners" aria-describedby="mark-table-help"
                            onClick={event => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setCorner(event.detail ? {
                                    x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height,
                                } : cursor ?? (corners.length === 1 ? { x: 0.9, y: 0.75 } : { x: 0.1, y: 0.15 }));
                            }}
                            onKeyDown={event => {
                                const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
                                if (!horizontal && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                                event.preventDefault();
                                const delta = (event.shiftKey ? 0.05 : 0.005) * (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
                                const field = horizontal ? 'x' : 'y';
                                setCursor(current => {
                                    const point = current ?? (corners.length === 1 ? { x: 0.9, y: 0.75 } : { x: 0.1, y: 0.15 });
                                    return { ...point, [field]: Math.min(1, Math.max(0, point[field] + delta)) };
                                });
                            }} />
                    )}
                </div>
            </div>
            {area && (
                <>
                    <div className="dashboard-field">
                        <label htmlFor="marked-table-header">Header row</label>
                        <select id="marked-table-header" className="dashboard-input" value={header} onChange={event => { setHeader(event.target.value); setError(''); }}>
                            <option value="">Select the row with column names</option>
                            <option value="none">No header, use numbered columns</option>
                            {headers.map((item, index) => <option key={index} value={index}>{item.label}</option>)}
                        </select>
                    </div>
                    {(totalPages ?? 1) > 1 && (
                        <div className="import-mapper-save">
                            <input
                                id="marked-table-all-pages"
                                type="checkbox"
                                checked={allPages}
                                onChange={event => setAllPages(event.target.checked)}
                            />
                            <label htmlFor="marked-table-all-pages">
                                Apply this table area to all pages (1–{totalPages})
                            </label>
                        </div>
                    )}
                </>
            )}
            {error && <p role="alert" className="import-warning">{error}</p>}
            <div className="import-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={onClose}>Cancel</button>
                {status === 'ready' && <button className="dashboard-secondary" type="button" onClick={() => setZoomed(value => !value)}>
                    {zoomed ? 'Fit page width' : 'Zoom in'}
                </button>}
                {area ? (
                    <>
                        <button className="dashboard-secondary" type="button" onClick={() => { setArea(undefined); setError(''); }}>Change area</button>
                        <button className="dashboard-primary" type="button" disabled={!header} onClick={() => {
                            setError(onApply({
                                page: page.page,
                                bounds: area,
                                header: activeHeader?.position ?? null,
                                allPages: (totalPages ?? 1) > 1 ? allPages : false,
                            }) ?? '');
                        }}>Match columns</button>
                    </>
                ) : status === 'ready' && (
                    <button className="dashboard-primary" type="button" disabled={!rectangle} onClick={chooseHeader}>Use table area</button>
                )}
            </div>
        </StatementImportDialog>
    );
}
