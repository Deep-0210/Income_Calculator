import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { LuArrowLeft, LuFileUp, LuHistory } from 'react-icons/lu';
import { ApiError, apiRequest, errorMessage } from '../Service/Service';
import {
    getImport,
    listBankMappings,
    listImports,
    readActiveImport,
    retryImport,
    saveActiveImport,
    saveImport,
    validImportId,
} from '../Service/StatementImport';
import { matchSavedMappings } from '../Service/StatementParsers/SavedMapping';
import { normalizeCurrency } from '../Utils/currency';
import { automaticImportProblem } from '../Service/StatementReview';
import DashboardShell, { DashboardSessionProps } from './DashboardShell';
import ImportHistory from './StatementImport/ImportHistory';
import ImportResultView from './StatementImport/ImportResult';
import ImportUpload from './StatementImport/ImportUpload';
import StatementImportDialog from './StatementImportDialog';
import StatementImportReview from './StatementImportReview';
import {
    ConfirmedRow,
    ImportConfirmation,
    ImportEnvelope,
    ImportResult,
    ParsedStatement,
    StatementReadProgress,
} from './Types/StatementImport';
import { Bank } from './Types/Type';
import './StatementImport.css';

const IMPORT_ROUTE = '/dashboard/import';
const MAX_PDF_BYTES = 10 * 1024 * 1024;

function formatFailureMessage(error: unknown): string {
    if (error instanceof Error && error.message.startsWith('This selection is too large')) {
        return error.message;
    }
    return errorMessage(error);
}

export default function StatementImport(props: DashboardSessionProps) {
    const navigate = useNavigate();
    const [urlParams] = useSearchParams();
    const importId = urlParams.get('importId');
    const showHistory = urlParams.get('view') === 'history';

    // Bank list state
    const [banks, setBanks] = useState<Bank[]>([]);
    const [bankId, setBankId] = useState('');
    const [bankError, setBankError] = useState('');
    const [loadingBanks, setLoadingBanks] = useState(true);
    const [bankReload, setBankReload] = useState(0);
    // Local PDF reading state
    const [file, setFile] = useState<File | null>(null);
    const [password, setPassword] = useState('');
    const [passwordFeedback, setPasswordFeedback] = useState<{ message: string; incorrect: boolean }>();
    const [protectedPdf, setProtectedPdf] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [reading, setReading] = useState(false);
    const [progress, setProgress] = useState<StatementReadProgress | null>(null);
    const [statement, setStatement] = useState<ParsedStatement | null>(null);
    const [refresh, setRefresh] = useState(0);

    // Submission & result state
    const [result, setResult] = useState<ImportResult | null>(null);
    const [error, setError] = useState('');
    const [resultError, setResultError] = useState('');
    const [resultRefresh, setResultRefresh] = useState(0);
    const [attempt, setAttempt] = useState<ImportConfirmation | null>(null);
    const [conflictId, setConflictId] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);

    const requestInProgress = useRef(false);
    const pickerRef = useRef<HTMLInputElement>(null);
    const passwordRef = useRef<HTMLInputElement>(null);
    const extractionRef = useRef<AbortController>();
    const redactRef = useRef<(text: string) => string>(text => text);
    const mountedRef = useRef(false);
    const checkingActiveRef = useRef(true);

    const savedBank = banks.find(bank => bank._id === bankId);
    const bankCurrency = normalizeCurrency(savedBank?.currency);
    const hasUnconfirmedDraft = Boolean(statement && !attempt);

    const backNavigation = useBlocker(({ historyAction, currentLocation, nextLocation }) => (
        hasUnconfirmedDraft
        && historyAction === 'POP'
        && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search)
    ));

    const envelope = useMemo<ImportEnvelope | null>(() => statement ? {
        bankId,
        statementHash: statement.statementHash,
        parserId: statement.parserId,
        parserVersion: statement.parserVersion,
        currency: bankCurrency,
        statementFrom: statement.statementFrom,
        statementTo: statement.statementTo,
    } : null, [bankId, bankCurrency, statement]);

    const redactStatementText = useCallback((text: string) => redactRef.current(text), []);

    useEffect(() => {
        const controller = new AbortController();
        setLoadingBanks(true);
        setBankError('');
        apiRequest<Bank[]>('banks', { signal: controller.signal })
            .then(value => {
                if (!controller.signal.aborted) setBanks(value);
            })
            .catch(cause => {
                if (!controller.signal.aborted) setBankError(errorMessage(cause));
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingBanks(false);
            });
        return () => controller.abort();
    }, [bankReload]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            extractionRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (showHistory || importId) extractionRef.current?.abort();
    }, [showHistory, importId]);

    useEffect(() => {
        if (!hasUnconfirmedDraft) return;
        const guard = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', guard);
        return () => window.removeEventListener('beforeunload', guard);
    }, [hasUnconfirmedDraft]);

    // Resume an active import saved in sessionStorage on initial mount.
    useEffect(() => {
        if (!checkingActiveRef.current) return;
        if (importId || showHistory) {
            checkingActiveRef.current = false;
            return;
        }

        const active = readActiveImport();
        if (!active) {
            checkingActiveRef.current = false;
            return;
        }
        if (active.importId) {
            checkingActiveRef.current = false;
            navigate(`${IMPORT_ROUTE}?importId=${active.importId}`, { replace: true });
            return;
        }

        const controller = new AbortController();
        listImports(1, controller.signal, active.requestId)
            .then(value => {
                if (controller.signal.aborted) return;
                checkingActiveRef.current = false;
                const found = value.imports[0];
                if (found) navigate(`${IMPORT_ROUTE}?importId=${found.importId}`, { replace: true });
                else setError('No saved import was found for the last request. Check import history or reopen the statement.');
            })
            .catch(cause => {
                if (!controller.signal.aborted) setError(errorMessage(cause));
            });

        return () => controller.abort();
    }, [importId, showHistory, navigate]);

    // Poll import status while `processing`.
    useEffect(() => {
        if (!importId) return;
        if (!validImportId(importId)) {
            setResultError('This import is unavailable.');
            return;
        }

        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        setResultError('');

        async function checkStatus() {
            try {
                const value = await getImport(importId!, controller.signal);
                if (controller.signal.aborted) return;
                setResult(value);
                setBankId(value.bankId);
                if (value.status === 'processing') {
                    timer = setTimeout(() => { void checkStatus(); }, 2000);
                } else if (readActiveImport()?.requestId === value.requestId) {
                    saveActiveImport(null);
                }
            } catch (cause) {
                if (!controller.signal.aborted) setResultError(errorMessage(cause));
            }
        }

        void checkStatus();
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [importId, resultRefresh]);

    function clearDraft() {
        extractionRef.current?.abort();
        setFile(null);
        setPassword('');
        setPasswordFeedback(undefined);
        setProtectedPdf(false);
        setShowPassword(false);
        setStatement(null);
        setAttempt(null);
        setError('');
        setConflictId(undefined);
        if (pickerRef.current) pickerRef.current.value = '';
    }

    function confirmNavigation(action: () => void) {
        if (hasUnconfirmedDraft) {
            setDiscardAction(() => () => {
                clearDraft();
                action();
            });
        } else {
            if (reading) clearDraft();
            action();
        }
    }

    function chooseFiles(files: FileList | null) {
        if (!files?.length || reading) return;
        setError('');
        if (files.length !== 1) {
            setError('Choose one PDF statement at a time.');
            return;
        }
        const selected = files[0];
        if (selected.size > MAX_PDF_BYTES) {
            setError('Choose a PDF that is 10 MiB or smaller.');
            return;
        }
        setFile(selected);
        setPassword('');
        setPasswordFeedback(undefined);
        setShowPassword(false);
        setProtectedPdf(false);
    }

    async function handleReadPdf(event: FormEvent) {
        event.preventDefault();
        if (!file || !savedBank || extractionRef.current || (protectedPdf && !password)) return;

        const controller = new AbortController();
        extractionRef.current = controller;
        setReading(true);
        setProgress(null);
        setError('');
        setPasswordFeedback(undefined);

        try {
            const pdf = await import('../Service/PdfStatement');
            try {
                const { extraction, session } = await pdf.readPdfStatement(file, password, controller.signal, setProgress, bankCurrency);
                redactRef.current = session?.redact ? text => session.redact(text) : text => text;
                await session?.close();
                if (controller.signal.aborted) return;

                let parsed = extraction.statement;
                let problem = automaticImportProblem(extraction, parsed, savedBank.name);
                if (problem && extraction.draft) {
                    const mappings = await listBankMappings(savedBank._id, controller.signal).catch(() => []);
                    if (controller.signal.aborted) return;
                    const match = matchSavedMappings(extraction.draft, mappings, bankCurrency);
                    if (match.status === 'matched' && !automaticImportProblem(extraction, match.statement, savedBank.name)) {
                        parsed = match.statement;
                        problem = undefined;
                    }
                }
                if (problem || !parsed) {
                    setError(problem ?? 'Could not read this statement format.');
                    setPassword('');
                    return;
                }
                setStatement({ ...parsed, statementHash: extraction.statementHash });
                setFile(null);
                setPassword('');
                setShowPassword(false);
                setProtectedPdf(false);
            } catch (cause) {
                if (controller.signal.aborted) return;
                if (cause instanceof pdf.StatementPasswordError) {
                    setProtectedPdf(true);
                    setPassword('');
                    setPasswordFeedback({ message: cause.message, incorrect: cause.incorrect });
                    requestAnimationFrame(() => passwordRef.current?.focus());
                    return;
                }
                setError(cause instanceof Error ? cause.message : 'This PDF could not be read.');
            }
        } catch {
            if (!controller.signal.aborted) setError('The PDF reader could not load. Try again.');
        } finally {
            extractionRef.current = undefined;
            setReading(false);
            setProgress(null);
        }
    }

    function openImport(id: string) {
        setResultError('');
        navigate(`${IMPORT_ROUTE}?importId=${id}`);
    }

    async function sendConfirmation(body: ImportConfirmation) {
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
                saveActiveImport(saved.status === 'processing'
                    ? { requestId: body.requestId, importId: saved.importId }
                    : null);
            }
            if (!mountedRef.current) return;
            setStatement(null);
            setAttempt(null);
            setResult(saved);
            openImport(saved.importId);
        } catch (cause) {
            setError(formatFailureMessage(cause));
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

    async function recoverByRequestId() {
        if (!attempt || requestInProgress.current) return;
        requestInProgress.current = true;
        setBusy(true);
        try {
            const history = await listImports(1, undefined, attempt.requestId);
            if (!mountedRef.current) return;
            const found = history.imports[0];
            if (!found) {
                setError('No saved import was found for this request yet. You can safely retry the same request.');
            } else {
                saveActiveImport({ requestId: attempt.requestId, importId: found.importId });
                setStatement(null);
                setAttempt(null);
                openImport(found.importId);
            }
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setBusy(false);
            requestInProgress.current = false;
        }
    }

    async function retryUnfinished() {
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

    const stage = importId ? 'Result' : statement ? 'Review' : 'Upload';
    const currentResult = result?.importId === importId ? result : null;

    return (
        <DashboardShell {...props} confirmNavigation={confirmNavigation}>
            <div className="import-workspace">
                <div className="import-top-line">
                    <button
                        type="button"
                        className="dashboard-text-action"
                        onClick={() => confirmNavigation(() => navigate('/dashboard'))}
                    >
                        <LuArrowLeft aria-hidden="true" /> Dashboard
                    </button>
                    <button
                        type="button"
                        className="dashboard-secondary"
                        onClick={() => confirmNavigation(() => navigate(showHistory ? IMPORT_ROUTE : `${IMPORT_ROUTE}?view=history`))}
                    >
                        {showHistory ? (
                            <><LuFileUp aria-hidden="true" /> New import</>
                        ) : (
                            <><LuHistory aria-hidden="true" /> Import history</>
                        )}
                    </button>
                </div>

                <div className="dashboard-overview-heading import-heading">
                    <h1>Import bank statement</h1>
                </div>

                {!showHistory && (
                    <ol className="import-steps" aria-label="Import progress">
                        {['Upload', 'Review', 'Result'].map(step => (
                            <li key={step} aria-current={step === stage ? 'step' : undefined}>{step}</li>
                        ))}
                    </ol>
                )}

                {showHistory ? (
                    <ImportHistory onOpen={openImport} />
                ) : importId ? (
                    <>
                        {resultError && (
                            <div className="import-warning" role="alert">
                                {resultError}{' '}
                                <button
                                    type="button"
                                    className="dashboard-text-action"
                                    onClick={() => setResultRefresh(value => value + 1)}
                                >
                                    Refresh status
                                </button>
                            </div>
                        )}
                        {currentResult ? (
                            <ImportResultView
                                result={currentResult}
                                retrying={busy}
                                onRetry={retryUnfinished}
                                onNew={() => {
                                    clearDraft();
                                    navigate(IMPORT_ROUTE);
                                }}
                            />
                        ) : (
                            !resultError && <p role="status">Loading import result…</p>
                        )}
                    </>
                ) : statement && envelope ? (
                    <>
                        {busy && <p className="import-progress" role="status">Importing transactions?</p>}
                        {error && <div role="alert" className="import-warning">{error}</div>}
                        {conflictId && (
                            <button className="dashboard-secondary" type="button"
                                onClick={() => confirmNavigation(() => openImport(conflictId))}>
                                View running import
                            </button>
                        )}
                        {attempt && !busy && (
                            <div className="import-actions">
                                <button className="dashboard-secondary" type="button" onClick={() => void recoverByRequestId()}>
                                    Check import status
                                </button>
                                <button className="dashboard-primary" type="button" onClick={() => void sendConfirmation(attempt)}>
                                    Retry same request
                                </button>
                            </div>
                        )}
                        <StatementImportReview
                            statement={statement}
                            envelope={envelope}
                            bankName={savedBank?.name ?? 'Saved bank'}
                            refresh={refresh}
                            locked={busy || Boolean(attempt)}
                            redact={redactStatementText}
                            onBack={() => confirmNavigation(() => {})}
                            onConfirm={(rows: ConfirmedRow[]) => void sendConfirmation({ ...envelope, requestId: crypto.randomUUID(), rows })}
                        />
                    </>
                ) : (
                    <ImportUpload
                        banks={banks}
                        bankId={bankId}
                        loadingBanks={loadingBanks}
                        bankError={bankError}
                        file={file}
                        password={password}
                        passwordFeedback={passwordFeedback}
                        protectedPdf={protectedPdf}
                        showPassword={showPassword}
                        reading={reading}
                        progress={progress}
                        error={error}
                        pickerRef={pickerRef}
                        passwordRef={passwordRef}
                        onBankChange={setBankId}
                        onBankAdded={bank => {
                            setBanks(current => [...current, bank].sort((a, b) => a.name.localeCompare(b.name)));
                            setBankId(bank._id);
                        }}
                        onBankUpdated={updated => {
                            setBanks(current => (
                                current.map(item => (item._id === updated._id ? updated : item))
                                    .sort((a, b) => a.name.localeCompare(b.name))
                            ));
                        }}
                        onBankDeleted={deletedId => {
                            setBanks(current => current.filter(item => item._id !== deletedId));
                            if (bankId === deletedId) {
                                setBankId('');
                            }
                        }}
                        onRetryBanks={() => setBankReload(value => value + 1)}
                        onChooseFiles={chooseFiles}
                        onClearDraft={clearDraft}
                        onPasswordChange={value => {
                            setPassword(value);
                            setPasswordFeedback(undefined);
                            setError('');
                        }}
                        onToggleShowPassword={() => setShowPassword(value => !value)}
                        onSubmit={handleReadPdf}
                        onCancelReading={() => {
                            extractionRef.current?.abort();
                            setPassword('');
                            setShowPassword(false);
                        }}
                    />
                )}

                {(discardAction || backNavigation.state === 'blocked') && (
                    <StatementImportDialog
                        title="Discard this review?"
                        onCancel={() => {
                            setDiscardAction(null);
                            backNavigation.reset?.();
                        }}
                    >
                        <p>The parsed statement will be discarded.</p>
                        <div className="dashboard-delete-actions">
                            <button
                                className="dashboard-secondary"
                                type="button"
                                autoFocus
                                onClick={() => {
                                    setDiscardAction(null);
                                    backNavigation.reset?.();
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                className="dashboard-primary dashboard-danger"
                                type="button"
                                onClick={() => {
                                    setDiscardAction(null);
                                    if (discardAction) discardAction();
                                    else {
                                        clearDraft();
                                        backNavigation.proceed?.();
                                    }
                                }}
                            >
                                Discard review
                            </button>
                        </div>
                    </StatementImportDialog>
                )}
            </div>
        </DashboardShell>
    );
}
