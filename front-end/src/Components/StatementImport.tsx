import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { LuArrowLeft, LuFileUp, LuHistory } from 'react-icons/lu';
import { ApiError, apiRequest, errorMessage } from '../Service/Service';
import {
    getImport,
    listBankMappings,
    listImports,
    maxRows,
    readActiveImport,
    retryImport,
    saveActiveImport,
    saveBankMapping,
    saveImport,
    validImportId,
} from '../Service/StatementImport';
import type { StatementPdfSession } from '../Service/PdfStatement';
import type { GenericStatementDraft } from '../Service/StatementParsers/GenericStatementLayout';
import { matchSavedMappings } from '../Service/StatementParsers/SavedMapping';
import { normalizeCurrency } from '../Utils/currency';
import { automaticImportProblem } from '../Service/StatementReview';
import DashboardShell, { DashboardSessionProps } from './DashboardShell';
import ColumnMapper from './StatementImport/ColumnMapper';
import ImportHistory from './StatementImport/ImportHistory';
import ImportResultView from './StatementImport/ImportResult';
import ImportUpload from './StatementImport/ImportUpload';
import MarkTableDialog from './StatementImport/MarkTableDialog';
import StatementImportDialog from './StatementImportDialog';
import StatementImportReview from './StatementImportReview';
import {
    ConfirmedRow,
    DEFAULT_OCR_LANGUAGE,
    ImportConfirmation,
    ImportEnvelope,
    ImportResult,
    OCR_LANGUAGES,
    OcrLanguage,
    ParsedStatement,
    SavedMappingPayload,
    StatementPage,
    StatementReadProgress,
} from './Types/StatementImport';
import { Bank } from './Types/Type';
import './StatementImport.css';

const IMPORT_ROUTE = '/dashboard/import';
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const OCR_LANGUAGE_STORAGE_KEY = 'statement-import-ocr-language';

function isOcrLanguage(value: string | null): value is OcrLanguage {
    return Boolean(value && OCR_LANGUAGES.some(item => item.code === value));
}

function readStoredOcrLanguage(): OcrLanguage {
    try {
        const stored = window.localStorage?.getItem?.(OCR_LANGUAGE_STORAGE_KEY) ?? null;
        return isOcrLanguage(stored) ? stored : DEFAULT_OCR_LANGUAGE;
    } catch {
        return DEFAULT_OCR_LANGUAGE;
    }
}

function saveStoredOcrLanguage(language: OcrLanguage) {
    try {
        window.localStorage?.setItem?.(OCR_LANGUAGE_STORAGE_KEY, language);
    } catch {
        // Ignore storage write errors when browser storage is restricted.
    }
}

function formatFailureMessage(error: unknown): string {
    if (error instanceof Error && error.message.startsWith('This selection is too large')) {
        return error.message;
    }
    return errorMessage(error);
}

type StatementFileKind = 'structured' | 'spreadsheet' | 'text' | 'image' | 'pdf';

function statementFileKind(selected: File): StatementFileKind {
    if (/\.(?:ofx|qfx|qif|mt940|sta|940)$/i.test(selected.name)
        || selected.type === 'application/x-ofx') {
        return 'structured';
    }
    if (/\.(?:csv|tsv|txt)$/i.test(selected.name)
        || selected.type === 'text/csv'
        || selected.type === 'text/tab-separated-values'
        || selected.type === 'text/plain') {
        return 'text';
    }
    if (/\.(?:xls|xlsx|ods)$/i.test(selected.name)
        || selected.type === 'application/vnd.ms-excel'
        || selected.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        || selected.type === 'application/vnd.oasis.opendocument.spreadsheet') {
        return 'spreadsheet';
    }
    if (/\.(?:png|jpe?g|webp)$/i.test(selected.name)
        || ['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)) {
        return 'image';
    }
    return 'pdf';
}

interface RecoveryContext {
    draft?: GenericStatementDraft;
    statementHash: string;
    pages: StatementPage[];
    previous?: Pick<ParsedStatement, 'evidence'>;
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
    const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>(readStoredOcrLanguage);
    const [ocrFailed, setOcrFailed] = useState(false);
    const [reading, setReading] = useState(false);
    const [progress, setProgress] = useState<StatementReadProgress | null>(null);
    const [statement, setStatement] = useState<ParsedStatement | null>(null);
    const [recovery, setRecovery] = useState<RecoveryContext | null>(null);
    const [mappingMode, setMappingMode] = useState(false);
    const [markingPage, setMarkingPage] = useState<StatementPage | null>(null);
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
    const sessionRef = useRef<StatementPdfSession | null>(null);
    const redactRef = useRef<(text: string) => string>(text => text);
    const mountedRef = useRef(false);
    const checkingActiveRef = useRef(true);

    const closePdfSession = useCallback(async () => {
        const activeSession = sessionRef.current;
        sessionRef.current = null;
        if (activeSession) await activeSession.close();
    }, []);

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
            void closePdfSession();
        };
    }, [closePdfSession]);

    useEffect(() => {
        if (showHistory || importId) {
            extractionRef.current?.abort();
            void closePdfSession();
        }
    }, [showHistory, importId, closePdfSession]);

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
        void closePdfSession();
        setFile(null);
        setPassword('');
        setPasswordFeedback(undefined);
        setProtectedPdf(false);
        setShowPassword(false);
        setOcrFailed(false);
        setStatement(null);
        setRecovery(null);
        setMappingMode(false);
        setMarkingPage(null);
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
            setError('Choose one PDF or CSV statement at a time.');
            return;
        }
        const selected = files[0];
        if (selected.size > MAX_PDF_BYTES) {
            setError('Choose a statement that is 10 MiB or smaller.');
            return;
        }
        void closePdfSession();
        setFile(selected);
        setRecovery(null);
        setMappingMode(false);
        setMarkingPage(null);
        setPassword('');
        setPasswordFeedback(undefined);
        setShowPassword(false);
        setProtectedPdf(false);
        setOcrFailed(false);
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
        setOcrFailed(false);
        setRecovery(null);
        setMappingMode(false);
        setMarkingPage(null);
        await closePdfSession();

        try {
            const kind = statementFileKind(file);
            if (kind === 'text' || kind === 'spreadsheet' || kind === 'structured') {
                const mappings = await listBankMappings(savedBank._id, controller.signal).catch(() => []);
                if (controller.signal.aborted) return;
                const extracted = kind === 'structured'
                    ? await (await import('../Service/StatementParsers/StructuredBankStatement')).readStructuredBankStatement(file, savedBank.name, bankCurrency, mappings)
                    : kind === 'spreadsheet'
                        ? await (await import('../Service/StatementParsers/SpreadsheetStatement')).readSpreadsheetStatement(file, savedBank.name, bankCurrency, mappings)
                        : await (await import('../Service/StatementParsers/CsvStatement')).readCsvStatement(file, savedBank.name, bankCurrency, mappings);
                if (controller.signal.aborted) return;
                redactRef.current = extracted.redact ?? (extracted.draft?.redact ? text => extracted.draft!.redact(text) : text => text);
                if (extracted.statement && !extracted.error) {
                    setStatement({ ...extracted.statement, statementHash: extracted.statementHash });
                    setFile(null);
                    setPassword('');
                    setShowPassword(false);
                    setProtectedPdf(false);
                    return;
                }
                if (extracted.draft?.layouts.length) {
                    setRecovery({
                        draft: extracted.draft,
                        statementHash: extracted.statementHash,
                        pages: extracted.pages,
                    });
                }
                setError(extracted.error ?? `Could not read this ${kind} statement format.`);
                return;
            }

            if (kind === 'image') {
                const images = await import('../Service/ImageStatement');
                const mappings = await listBankMappings(savedBank._id, controller.signal).catch(() => []);
                if (controller.signal.aborted) return;
                const extracted = await images.readImageStatement(
                    file,
                    savedBank.name,
                    bankCurrency,
                    mappings,
                    controller.signal,
                    setProgress,
                    ocrLanguage,
                );
                if (controller.signal.aborted) return;
                redactRef.current = extracted.redact;
                if (extracted.statement && !extracted.error) {
                    setStatement({ ...extracted.statement, statementHash: extracted.statementHash });
                    setFile(null);
                    setPassword('');
                    setShowPassword(false);
                    setProtectedPdf(false);
                    return;
                }
                if (extracted.draft?.layouts.length) {
                    setRecovery({
                        draft: extracted.draft,
                        statementHash: extracted.statementHash,
                        pages: extracted.pages,
                    });
                }
                setOcrFailed(true);
                setError(extracted.error ?? 'Could not read this statement image format.');
                return;
            }

            const pdf = await import('../Service/PdfStatement');
            try {
                const { extraction, session } = await pdf.readPdfStatement(file, password, controller.signal, setProgress, bankCurrency, ocrLanguage);
                redactRef.current = session?.redact ? text => session.redact(text) : text => text;
                if (controller.signal.aborted) {
                    await session?.close();
                    return;
                }

                let parsed = extraction.statement;
                let problem = automaticImportProblem(extraction, parsed, savedBank.name);
                if (problem && extraction.draft) {
                    const mappings = await listBankMappings(savedBank._id, controller.signal).catch(() => []);
                    if (controller.signal.aborted) {
                        await session?.close();
                        return;
                    }
                    const match = matchSavedMappings(extraction.draft, mappings, bankCurrency);
                    if (match.status === 'matched' && !automaticImportProblem(extraction, match.statement, savedBank.name)) {
                        parsed = match.statement;
                        problem = undefined;
                    }
                }
                if (problem || !parsed) {
                    sessionRef.current = session ?? null;
                    setRecovery({
                        draft: extraction.draft,
                        statementHash: extraction.statementHash,
                        pages: extraction.pages,
                        previous: extraction.statement,
                    });
                    setOcrFailed(extraction.pages.some(page => page.source !== 'native'));
                    setError(problem ?? 'Could not read this statement format.');
                    setPassword('');
                    return;
                }
                await session?.close();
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
                setError(cause instanceof Error ? cause.message : 'This statement could not be read.');
            }
        } catch (cause) {
            if (!controller.signal.aborted) {
                setError(cause instanceof Error ? cause.message : 'The statement reader could not load. Try again.');
            }
        } finally {
            extractionRef.current = undefined;
            setReading(false);
            setProgress(null);
        }
    }

    async function handleApplyManualMapping(mappedStatement: ParsedStatement, savedMapping?: SavedMappingPayload) {
        if (savedMapping && savedBank) {
            try {
                await saveBankMapping(savedBank._id, savedMapping);
            } catch {
                // Keep the statement ready for review even if storing the bank shortcut fails.
            }
        }
        await closePdfSession();
        setRecovery(null);
        setMappingMode(false);
        setMarkingPage(null);
        setOcrFailed(false);
        setError('');
        setStatement(mappedStatement);
        setFile(null);
        setPassword('');
        setShowPassword(false);
        setProtectedPdf(false);
    }

    function openPdfTableSelector() {
        if (!sessionRef.current || !recovery?.pages.length) return;
        const defaultPage = recovery.pages.find(page => page.status === 'read' || page.status === 'needs-review') ?? recovery.pages[0];
        setMarkingPage(defaultPage);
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
            let saved: ImportResult;
            if (body.rows.length <= maxRows) {
                saved = await saveImport(body);
            } else {
                const chunks: ConfirmedRow[][] = [];
                for (let index = 0; index < body.rows.length; index += maxRows) {
                    chunks.push(body.rows.slice(index, index + maxRows));
                }
                let lastSaved: ImportResult | undefined;
                for (let batchIndex = 0; batchIndex < chunks.length; batchIndex++) {
                    const chunk = chunks[batchIndex];
                    const requestId = batchIndex === 0 ? body.requestId : crypto.randomUUID();
                    const chunkDates = chunk.map(row => row.amountDate).filter(Boolean).sort();
                    let current = await saveImport({
                        ...body,
                        requestId,
                        statementFrom: chunkDates[0] ?? body.statementFrom,
                        statementTo: chunkDates.at(-1) ?? body.statementTo,
                        rows: chunk,
                    });
                    // Wait until backend releases the bank lock if a batch entered async processing before sending the next slice.
                    let polls = 0;
                    while (current.status === 'processing' && polls < 15) {
                        await new Promise(resolve => setTimeout(resolve, 1000));
                        current = await getImport(current.importId);
                        polls++;
                    }
                    if (current.status === 'processing') {
                        throw new Error(`Batch ${batchIndex + 1} is still processing. Check Import history before continuing remaining rows.`);
                    }
                    lastSaved = current;
                }
                saved = lastSaved!;
            }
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
                ) : mappingMode && recovery?.draft ? (
                    <ColumnMapper
                        draft={recovery.draft}
                        bankName={savedBank?.name ?? 'Saved bank'}
                        bankCurrency={bankCurrency}
                        statementHash={recovery.statementHash}
                        canSaveMapping={Boolean(savedBank)}
                        hasPdfSession={Boolean(sessionRef.current && recovery.pages.length)}
                        onOpenPdfSelector={openPdfTableSelector}
                        onCancel={() => setMappingMode(false)}
                        onApply={handleApplyManualMapping}
                    />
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
                        ocrLanguage={ocrLanguage}
                        ocrRetryHint={ocrFailed}
                        reading={reading}
                        progress={progress}
                        error={error}
                        canMapManually={Boolean(recovery?.draft?.layouts.length)}
                        canMarkPdfTable={Boolean(sessionRef.current && recovery?.pages.length)}
                        pickerRef={pickerRef}
                        passwordRef={passwordRef}
                        onBankChange={nextBankId => {
                            if (nextBankId !== bankId) {
                                void closePdfSession();
                                setRecovery(null);
                                setMappingMode(false);
                                setMarkingPage(null);
                                setOcrFailed(false);
                                setError('');
                            }
                            setBankId(nextBankId);
                        }}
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
                            setOcrFailed(false);
                            setError('');
                        }}
                        onToggleShowPassword={() => setShowPassword(value => !value)}
                        onOcrLanguageChange={value => {
                            setOcrLanguage(value);
                            saveStoredOcrLanguage(value);
                            setOcrFailed(false);
                            setError('');
                        }}
                        onOpenColumnMapper={() => {
                            if (recovery?.draft?.layouts.length) setMappingMode(true);
                        }}
                        onOpenMarkTable={openPdfTableSelector}
                        onSubmit={handleReadPdf}
                        onCancelReading={() => {
                            extractionRef.current?.abort();
                            setPassword('');
                            setShowPassword(false);
                        }}
                    />
                )}

                {markingPage && sessionRef.current && recovery && (
                    <MarkTableDialog
                        page={markingPage}
                        totalPages={recovery.pages.length}
                        pdf={sessionRef.current}
                        onClose={() => setMarkingPage(null)}
                        onApply={area => {
                            if (!sessionRef.current) return 'PDF session is no longer available.';
                            try {
                                const markedDraft = sessionRef.current.mapTable(area, recovery.previous);
                                redactRef.current = markedDraft.redact;
                                setRecovery(current => current ? { ...current, draft: markedDraft } : null);
                                setMarkingPage(null);
                                setMappingMode(true);
                                return undefined;
                            } catch (cause) {
                                return cause instanceof Error ? cause.message : 'Could not read the marked table.';
                            }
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
