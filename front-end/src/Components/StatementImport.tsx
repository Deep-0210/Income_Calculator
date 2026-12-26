import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { LuArrowLeft, LuCheck, LuEye, LuEyeOff, LuFileUp, LuHistory, LuPlus } from 'react-icons/lu';
import { ApiError, apiRequest, errorMessage } from '../Service/Service';
import { getImport, listImports, readActiveImport, retryImport, saveActiveImport, saveImport, validImportId } from '../Service/StatementImport';
import BankEditor from './BankEditor';
import DashboardShell, { DashboardSessionProps } from './DashboardShell';
import StatementImportDialog from './StatementImportDialog';
import StatementColumnMapping, { MappedStatement } from './StatementColumnMapping';
import StatementImportReview, { inr } from './StatementImportReview';
import { GenericStatementDraft } from '../Service/StatementParsers/GenericStatementLayout';
import { Bank } from './Types/Type';
import { ConfirmedRow, ImportConfirmation, ImportEnvelope, ImportHistory, ImportResult, ParsedStatement, StatementRow } from './Types/StatementImport';
import './StatementImport.css';

const importRoute = '/dashboard/import';
const tenMiB = 10 * 1024 * 1024;

function failureMessage(error: unknown) {
    return error instanceof Error && error.message.startsWith('This selection is too large') ? error.message : errorMessage(error);
}

function History({ onOpen }: { onOpen: (id: string) => void }) {
    const [page, setPage] = useState(1);
    const [reload, setReload] = useState(0);
    const [history, setHistory] = useState<ImportHistory | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        setHistory(null);
        listImports(page, controller.signal).then(value => {
            if (!controller.signal.aborted) setHistory(value);
        }).catch(cause => {
            if (!controller.signal.aborted) setError(errorMessage(cause));
        });
        return () => controller.abort();
    }, [page, reload]);
    return <section className="dashboard-panel import-panel" aria-labelledby="import-history-heading">
        <div className="import-section-heading"><h2 id="import-history-heading">Import history</h2></div>
        {error ? <p role="alert" className="import-warning">{error} <button className="dashboard-text-action" onClick={() => setReload(value => value + 1)}>Retry</button></p>
            : !history ? <p role="status">Loading import history…</p>
                : !history.imports.length ? <p>No statement imports yet.</p>
                    : <ul className="import-history">{history.imports.map(item => <li key={item.importId}>
                        <div><strong>{item.bankName}</strong><span>{new Date(item.createdAt).toLocaleString()}</span></div>
                        <div><span className="import-status" data-status={item.status === 'completed' ? 'ready' : 'possible_duplicate'}>
                            {item.status === 'completed' ? 'Completed' : item.status === 'processing' ? 'Processing' : 'Needs attention'}
                        </span><span>{item.inserted} saved · {item.alreadyImported} already imported · {item.pending + item.failed + item.needsReview} unfinished</span></div>
                        <button type="button" className="dashboard-secondary" onClick={() => onOpen(item.importId)}>View result</button>
                    </li>)}</ul>}
        {history && history.totalPages > 1 && <div className="import-pagination">
            <button type="button" className="dashboard-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>{page} / {history.totalPages}</span>
            <button type="button" className="dashboard-secondary" disabled={page >= history.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
    </section>;
}

function Result({ result, excluded, retrying, onRetry, onReview, onNew }: {
    result: ImportResult;
    excluded?: number;
    retrying: boolean;
    onRetry: () => void;
    onReview: (rows: StatementRow[]) => void;
    onNew: () => void;
}) {
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => { heading.current?.focus(); }, [result.status, result.importId]);
    const { summary } = result;
    const review = result.rows.flatMap(row => row.status === 'needs_review' && row.input ? [row.input] : []);
    const unresolved = result.rows.filter(row => row.status === 'failed' || row.status === 'needs_review');
    const from = [summary.from, result.statementFrom].filter((date): date is string => Boolean(date)).sort()[0];
    const to = [summary.to, result.statementTo].filter((date): date is string => Boolean(date)).sort().at(-1);
    const params = new URLSearchParams({ bankId: result.bankId });
    if (from && to) { params.set('from', from); params.set('to', to); }
    return <section className="dashboard-panel import-panel import-result" aria-labelledby="import-result-heading">
        <div className="import-section-heading">
            <div><h2 id="import-result-heading" tabIndex={-1} ref={heading}>{result.status === 'completed' ? 'Import complete' : result.status === 'processing' ? 'Importing transactions…' : 'Import needs attention'}</h2>
                <p>{result.bankName}</p></div>
            {result.status === 'completed' && <span className="import-status" data-status="ready"><LuCheck aria-hidden="true" /> Saved</span>}
        </div>
        <dl className="import-totals" aria-live="polite">
            <div><dt>Imported</dt><dd>{summary.inserted}</dd></div><div><dt>Already imported</dt><dd>{summary.alreadyImported}</dd></div>
            {result.status !== 'completed' && <div><dt>Unfinished</dt><dd>{summary.pending}</dd></div>}
            <div><dt>Failed</dt><dd>{summary.failed}</dd></div>
            {summary.needsReview > 0 && <div><dt>Needs review</dt><dd>{summary.needsReview}</dd></div>}
            {excluded !== undefined && <div><dt>Excluded before import</dt><dd>{excluded}</dd></div>}
            <div><dt>Income added</dt><dd>{inr(summary.incomeAdded)}</dd></div><div><dt>Expenses added</dt><dd>{inr(summary.expensesAdded)}</dd></div><div><dt>Net added</dt><dd>{inr(summary.netAdded)}</dd></div>
        </dl>
        {unresolved.length > 0 && <details className="import-warning" open>
            <summary>Rows needing attention</summary>
            <ul className="import-matches">{unresolved.map(row => <li key={row.sourceRowId}>
                <strong>{row.input?.description || row.sourceRowId}</strong>
                <span>{row.input && `${row.input.amountDate} · ${inr(row.input.amount)} · `}{row.status === 'needs_review' ? 'Matching transactions changed.' : 'This write could not be confirmed.'}</span>
            </li>)}</ul>
        </details>}
        <div className="import-actions">
            {result.status !== 'processing' && <button type="button" className="dashboard-secondary" disabled={retrying} onClick={onNew}>Import another statement</button>}
            {review.length > 0 && <button type="button" className="dashboard-secondary" disabled={retrying} onClick={() => onReview(review)}>Review affected rows</button>}
            {result.retryable && <button type="button" className="dashboard-primary" disabled={retrying} onClick={onRetry}>{retrying ? 'Retrying…' : 'Retry unfinished rows'}</button>}
            <Link className={result.retryable ? 'dashboard-secondary' : 'dashboard-primary'} to={`/dashboard?${params}`}>View transactions</Link>
        </div>
    </section>;
}

export default function StatementImport(props: DashboardSessionProps) {
    const navigate = useNavigate();
    const [url] = useSearchParams();
    const importId = url.get('importId');
    const showHistory = url.get('view') === 'history';
    const [banks, setBanks] = useState<Bank[]>([]);
    const [bankId, setBankId] = useState('');
    const [showAddBank, setShowAddBank] = useState(false);
    const [bankError, setBankError] = useState('');
    const [loadingBanks, setLoadingBanks] = useState(true);
    const [bankReload, setBankReload] = useState(0);
    const [file, setFile] = useState<File | null>(null);
    const [password, setPassword] = useState('');
    const [protectedPdf, setProtectedPdf] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [reading, setReading] = useState(false);
    const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
    const [dragging, setDragging] = useState(false);
    const [statement, setStatement] = useState<ParsedStatement | null>(null);
    const [columnDraft, setColumnDraft] = useState<{ draft: GenericStatementDraft; hash: string; selection: MappedStatement } | null>(null);
    const [mappingOpen, setMappingOpen] = useState(false);
    const [mappingVersion, setMappingVersion] = useState(0);
    const [refresh, setRefresh] = useState(0);
    const [result, setResult] = useState<ImportResult | null>(null);
    const [excluded, setExcluded] = useState<number>();
    const [error, setError] = useState('');
    const [resultError, setResultError] = useState('');
    const [resultRefresh, setResultRefresh] = useState(0);
    const [attempt, setAttempt] = useState<ImportConfirmation | null>(null);
    const [conflictId, setConflictId] = useState<string>();
    const [busy, setBusy] = useState(false);
    const requestInProgress = useRef(false);
    const [discard, setDiscard] = useState<(() => void) | null>(null);
    const picker = useRef<HTMLInputElement>(null);
    const passwordField = useRef<HTMLInputElement>(null);
    const extraction = useRef<AbortController>();
    const mounted = useRef(false);
    const savedBank = banks.find(bank => bank._id === bankId);
    const starting = useRef(true);
    const unconfirmed = Boolean((statement || columnDraft) && !attempt);
    const backNavigation = useBlocker(({ historyAction, currentLocation, nextLocation }) =>
        unconfirmed && historyAction === 'POP' && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));

    const envelope = useMemo<ImportEnvelope | null>(() => statement ? {
        bankId, statementHash: statement.statementHash, parserId: statement.parserId,
        parserVersion: statement.parserVersion, currency: 'INR', statementFrom: statement.statementFrom, statementTo: statement.statementTo,
    } : null, [bankId, statement]);

    useEffect(() => {
        const controller = new AbortController();
        setLoadingBanks(true);
        setBankError('');
        apiRequest<Bank[]>('banks', { signal: controller.signal }).then(value => {
            if (!controller.signal.aborted) setBanks(value);
        }).catch(cause => {
            if (!controller.signal.aborted) setBankError(errorMessage(cause));
        }).finally(() => {
            if (!controller.signal.aborted) setLoadingBanks(false);
        });
        return () => controller.abort();
    }, [bankReload]);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; extraction.current?.abort(); };
    }, []);

    useEffect(() => {
        if (!unconfirmed) return;
        const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', guard);
        return () => window.removeEventListener('beforeunload', guard);
    }, [unconfirmed]);

    useEffect(() => {
        if (!starting.current) return;
        if (importId || showHistory) { starting.current = false; return; }
        const active = readActiveImport();
        if (!active) { starting.current = false; return; }
        if (active.importId) {
            starting.current = false;
            navigate(`${importRoute}?importId=${active.importId}`, { replace: true });
            return;
        }
        const controller = new AbortController();
        listImports(1, controller.signal, active.requestId).then(value => {
            if (controller.signal.aborted) return;
            starting.current = false;
            const found = value.imports[0];
            if (found) navigate(`${importRoute}?importId=${found.importId}`, { replace: true });
            else setError('No saved import was found for the last request. Check import history or reopen the statement.');
        }).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
        return () => controller.abort();
    }, [importId, showHistory, navigate]);

    useEffect(() => {
        if (!importId) return;
        if (!validImportId(importId)) {
            setResultError('This import is unavailable.');
            return;
        }
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        setResultError('');
        async function check() {
            try {
                const value = await getImport(importId!, controller.signal);
                if (controller.signal.aborted) return;
                setResult(value);
                setBankId(value.bankId);
                if (value.status === 'processing') timer = setTimeout(() => { void check(); }, 2000);
                else if (readActiveImport()?.requestId === value.requestId) saveActiveImport(null);
            } catch (cause) {
                if (!controller.signal.aborted) setResultError(errorMessage(cause));
            }
        }
        void check();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [importId, resultRefresh]);

    function clearDraft() {
        extraction.current?.abort();
        setFile(null);
        setPassword('');
        setProtectedPdf(false);
        setShowPassword(false);
        setStatement(null);
        setColumnDraft(null);
        setMappingOpen(false);
        setAttempt(null);
        setError('');
        setConflictId(undefined);
        if (picker.current) picker.current.value = '';
    }

    function confirmNavigation(action: () => void) {
        if (unconfirmed) setDiscard(() => () => { clearDraft(); action(); });
        else action();
    }

    function chooseFile(files: FileList | null) {
        if (!files?.length || reading) return;
        setError('');
        if (files.length !== 1) { setError('Choose one PDF statement at a time.'); return; }
        const selected = files[0];
        if (selected.size > tenMiB) { setError('Choose a PDF that is 10 MiB or smaller.'); return; }
        setFile(selected);
        setPassword('');
        setShowPassword(false);
        setProtectedPdf(false);
    }

    async function read(event: FormEvent) {
        event.preventDefault();
        if (!file || !savedBank || extraction.current || (protectedPdf && !password)) return;
        const controller = new AbortController();
        extraction.current = controller;
        setReading(true);
        setProgress(null);
        setError('');
        try {
            const pdf = await import('../Service/PdfStatement');
            try {
                const parsed = await pdf.readPdfStatement(file, password, controller.signal, (page, total) => setProgress({ page, total }));
                if (controller.signal.aborted) return;
                if (parsed.draft) {
                    const layoutIndex = parsed.layoutIndex ?? 0;
                    setColumnDraft({
                        draft: parsed.draft, hash: parsed.statementHash,
                        selection: { layoutIndex, mapping: parsed.draft.layouts[layoutIndex].mapping },
                    });
                }
                if (parsed.statement) setStatement({ ...parsed.statement, statementHash: parsed.statementHash });
                setMappingOpen(!parsed.statement);
                setFile(null);
                setPassword('');
                setShowPassword(false);
                setProtectedPdf(false);
            } catch (cause) {
                if (controller.signal.aborted) return;
                if (cause instanceof pdf.StatementPasswordError) {
                    setProtectedPdf(true);
                    setPassword('');
                    requestAnimationFrame(() => passwordField.current?.focus());
                }
                setError(cause instanceof Error ? cause.message : 'This PDF could not be read.');
            }
        } catch {
            if (!controller.signal.aborted) setError('The PDF reader could not load. Try again.');
        } finally {
            extraction.current = undefined;
            setReading(false);
            setProgress(null);
        }
    }

    function openImport(id: string, exclusion?: number) {
        setExcluded(exclusion);
        setResultError('');
        navigate(`${importRoute}?importId=${id}`);
    }

    async function send(body: ImportConfirmation, exclusion?: number) {
        if (requestInProgress.current) return;
        requestInProgress.current = true;
        setAttempt(body);
        setBusy(true);
        setError('');
        setConflictId(undefined);
        saveActiveImport({ requestId: body.requestId });
        try {
            const saved = await saveImport(body);
            if (readActiveImport()?.requestId === body.requestId) {
                saveActiveImport(saved.status === 'processing' ? { requestId: body.requestId, importId: saved.importId } : null);
            }
            if (!mounted.current) return;
            setStatement(null);
            setColumnDraft(null);
            setAttempt(null);
            setResult(saved);
            openImport(saved.importId, exclusion);
        } catch (cause) {
            setError(failureMessage(cause));
            if (cause instanceof ApiError && (cause.code === 'IMPORT_PREVIEW_STALE' || cause.code === 'IMPORT_INVALID_ROWS')) {
                setRefresh(value => value + 1);
            }
            if (cause instanceof ApiError && cause.code === 'IMPORT_IN_PROGRESS' && validImportId(cause.details?.importId)) {
                setConflictId(cause.details.importId);
            }
            if (cause instanceof ApiError && [400, 404, 409, 413, 429].includes(cause.status)) {
                setAttempt(null);
                if (readActiveImport()?.requestId === body.requestId) saveActiveImport(null);
            }
        } finally {
            setBusy(false);
            requestInProgress.current = false;
        }
    }

    async function recover() {
        if (!attempt || requestInProgress.current) return;
        requestInProgress.current = true;
        setBusy(true);
        try {
            const history = await listImports(1, undefined, attempt.requestId);
            if (!mounted.current) return;
            const found = history.imports[0];
            if (!found) setError('No saved import was found for this request yet. You can safely retry the same request.');
            else {
                saveActiveImport({ requestId: attempt.requestId, importId: found.importId });
                setStatement(null);
                setColumnDraft(null);
                setAttempt(null);
                openImport(found.importId, excluded);
            }
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setBusy(false);
            requestInProgress.current = false;
        }
    }

    async function retryResult() {
        if (!validImportId(importId) || requestInProgress.current) return;
        requestInProgress.current = true;
        setBusy(true);
        setResultError('');
        try {
            setResult(await retryImport(importId));
        } catch (cause) {
            setResultError(errorMessage(cause));
        } finally {
            setBusy(false);
            requestInProgress.current = false;
        }
    }

    const stage = importId ? 'Result' : statement || columnDraft ? 'Review' : 'Upload';
    const currentResult = result?.importId === importId ? result : null;

    return (
        <DashboardShell {...props} confirmNavigation={confirmNavigation}>
            <div className="import-workspace">
                <div className="import-top-line">
                    <button type="button" className="dashboard-text-action" onClick={() => confirmNavigation(() => navigate('/dashboard'))}><LuArrowLeft aria-hidden="true" /> Dashboard</button>
                    <button type="button" className="dashboard-secondary" onClick={() => confirmNavigation(() => navigate(showHistory ? importRoute : `${importRoute}?view=history`))}>
                        {showHistory ? <><LuFileUp aria-hidden="true" /> New import</> : <><LuHistory aria-hidden="true" /> Import history</>}
                    </button>
                </div>
                <div className="dashboard-overview-heading import-heading"><h1>Import bank statement</h1></div>
                {!showHistory && <ol className="import-steps" aria-label="Import progress">
                    {['Upload', 'Review', 'Result'].map(step => <li key={step} aria-current={step === stage ? 'step' : undefined}>{step}</li>)}
                </ol>}
                {showHistory ? <History onOpen={openImport} /> : importId ? (
                    <>
                        {resultError && <div className="import-warning" role="alert">{resultError} <button type="button" className="dashboard-text-action" onClick={() => setResultRefresh(value => value + 1)}>Refresh status</button></div>}
                        {currentResult ? <Result result={currentResult} excluded={excluded} retrying={busy} onRetry={retryResult}
                            onNew={() => { clearDraft(); navigate(importRoute); }}
                            onReview={rows => {
                                setStatement({ parserId: currentResult.parserId, parserVersion: currentResult.parserVersion,
                                    statementHash: currentResult.statementHash, detectedCurrency: 'INR', statementFrom: currentResult.statementFrom,
                                    statementTo: currentResult.statementTo, reconciled: false, rows,
                                    issues: [{ page: 1, message: 'These previously confirmed rows need a new duplicate review.' }] });
                                setBankId(currentResult.bankId);
                                navigate(importRoute);
                            }} />
                            : !resultError && <p role="status">Loading import result…</p>}
                    </>
                ) : statement && envelope || columnDraft ? (
                    <>
                        {mappingOpen && columnDraft && <StatementColumnMapping
                            draft={columnDraft.draft} initial={columnDraft.selection}
                            onCancel={() => statement ? setMappingOpen(false) : confirmNavigation(() => {})}
                            onApply={(parsed, selection) => {
                                setStatement({ ...parsed, statementHash: columnDraft.hash });
                                setColumnDraft({ ...columnDraft, selection });
                                setMappingVersion(version => version + 1);
                                setMappingOpen(false);
                            }} />}
                        {statement && envelope && <div hidden={mappingOpen}>
                        {busy && <p className="import-progress" role="status">Importing transactions…</p>}
                        {error && <div role="alert" className="import-warning">{error}</div>}
                        {conflictId && <button type="button" className="dashboard-secondary" onClick={() => confirmNavigation(() => openImport(conflictId))}>View running import</button>}
                        {attempt && !busy && <div className="import-actions">
                            <button type="button" className="dashboard-secondary" onClick={() => void recover()}>Check import status</button>
                            <button type="button" className="dashboard-primary" onClick={() => void send(attempt, excluded)}>Retry same request</button>
                        </div>}
                        {columnDraft && !busy && !attempt && <div className="import-actions import-mapping-actions">
                            <button type="button" className="dashboard-secondary" onClick={() => setMappingOpen(true)}>Adjust columns</button>
                        </div>}
                        <StatementImportReview statement={statement} envelope={envelope} bankName={savedBank?.name ?? currentResult?.bankName ?? 'Saved bank'}
                            key={mappingVersion}
                            refresh={refresh} locked={busy || Boolean(attempt)} onBack={() => confirmNavigation(() => {})} onCancel={() => confirmNavigation(() => navigate('/dashboard'))}
                            onConfirm={(rows: ConfirmedRow[], count: number) => {
                                setExcluded(count);
                                void send({ ...envelope, requestId: crypto.randomUUID(), rows }, count);
                            }} />
                        </div>}
                    </>
                ) : (
                    <section className="dashboard-panel import-panel import-upload" aria-labelledby="import-upload-heading">
                        <div className="import-section-heading"><div><h2 id="import-upload-heading">Upload a statement</h2>
                            <p>Use a text-based INR statement from your bank. You can match the columns if the layout needs review.</p></div></div>
                        <div className="dashboard-field">
                            <div className="dashboard-field-heading"><label htmlFor="statement-bank">Bank / account</label>
                                <button type="button" className="dashboard-text-action" disabled={reading || loadingBanks} onClick={() => setShowAddBank(value => !value)}><LuPlus aria-hidden="true" /> Add bank</button></div>
                            <select form="statement-upload-form" id="statement-bank" className="dashboard-input" value={bankId} disabled={reading || loadingBanks} required onChange={event => setBankId(event.target.value)}>
                                <option value="">{loadingBanks ? 'Loading saved banks…' : 'Select a bank / account'}</option>
                                {banks.map(bank => <option value={bank._id} key={bank._id}>{bank.name}</option>)}
                            </select>
                            {bankError && <p role="alert" className="dashboard-field-error">{bankError} <button className="dashboard-text-action" type="button" onClick={() => setBankReload(value => value + 1)}>Retry</button></p>}
                        </div>
                        {showAddBank && <BankEditor onCancel={() => setShowAddBank(false)} onAdded={bank => {
                            setBanks(current => [...current, bank].sort((a, b) => a.name.localeCompare(b.name)));
                            setBankId(bank._id);
                            setShowAddBank(false);
                        }} />}
                        <form id="statement-upload-form" className="import-form" onSubmit={read} aria-busy={reading}>
                            <div className="import-drop" data-dragging={dragging}
                                onDragOver={event => { event.preventDefault(); if (!reading) setDragging(true); }}
                                onDragLeave={() => setDragging(false)}
                                onDrop={event => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files); }}>
                                <div className="import-upload-icon"><LuFileUp aria-hidden="true" /></div>
                                <strong>Choose a PDF bank statement</strong>
                                <p>Drop a file here or browse. Up to 10 MiB and 100 pages.</p>
                                <input ref={picker} id="statement-file" type="file" accept="application/pdf,.pdf" hidden disabled={reading}
                                    onChange={event => { chooseFile(event.currentTarget.files); event.currentTarget.value = ''; }} />
                                <button className="dashboard-secondary" type="button" disabled={reading} onClick={() => picker.current?.click()}>Browse files</button>
                            </div>
                            {file && <div className="import-file"><div><strong>{file.name}</strong><span>{Math.max(1, Math.ceil(file.size / 1024))} KB</span></div>
                                <button type="button" className="dashboard-text-action" disabled={reading} onClick={clearDraft}>Remove file</button></div>}
                            {file && <div className="dashboard-field">
                                <label htmlFor="statement-password">PDF password {protectedPdf ? '' : '(if required)'}</label>
                                <div className="import-password">
                                    <input id="statement-password" className="dashboard-input" ref={passwordField} value={password}
                                        type={showPassword ? 'text' : 'password'} autoComplete="off" autoCapitalize="none" spellCheck={false}
                                        required={protectedPdf} readOnly={reading} onChange={event => { setPassword(event.target.value); setError(''); }} />
                                    <button type="button" className="dashboard-secondary" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide PDF password' : 'Show PDF password'}>
                                        {showPassword ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
                                    </button>
                                </div>
                            </div>}
                            <p className="import-privacy">Your PDF and password are processed on this device.</p>
                            {error && <p role="alert" className="import-warning">{error}</p>}
                            {reading && <div className="import-progress" role="status">{progress ? `Reading page ${progress.page} of ${progress.total}` : 'Opening statement…'}
                                <progress aria-label="Statement reading progress" max={progress?.total} value={progress?.page} /></div>}
                            <div className="import-actions import-upload-actions">
                                {reading ? <button className="dashboard-secondary" type="button" onClick={() => {
                                    extraction.current?.abort();
                                    setPassword('');
                                    setShowPassword(false);
                                }}>Cancel reading</button> : <Link to="/dashboard" className="dashboard-secondary">Cancel</Link>}
                                <button className="dashboard-primary" type="submit" disabled={reading || !file || !savedBank || protectedPdf && !password}>Read statement</button>
                            </div>
                        </form>
                    </section>
                )}
                {(discard || backNavigation.state === 'blocked') && <StatementImportDialog title="Discard this review?" onCancel={() => {
                    setDiscard(null);
                    backNavigation.reset?.();
                }}>
                    <p>Your selections and edits for this statement will be lost.</p>
                    <div className="dashboard-delete-actions">
                        <button className="dashboard-secondary" type="button" autoFocus onClick={() => { setDiscard(null); backNavigation.reset?.(); }}>Cancel</button>
                        <button className="dashboard-primary dashboard-danger" type="button" onClick={() => {
                            setDiscard(null);
                            if (discard) discard();
                            else { clearDraft(); backNavigation.proceed?.(); }
                        }}>Discard review</button>
                    </div>
                </StatementImportDialog>}
            </div>
        </DashboardShell>
    );
}
