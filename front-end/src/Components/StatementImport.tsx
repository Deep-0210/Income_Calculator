import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { LuArrowLeft, LuFileUp, LuHistory } from 'react-icons/lu';
import { ApiError, apiRequest, errorMessage } from '../Service/Service';
import {
    deleteBankMapping,
    getImport,
    listBankMappings,
    listImports,
    readActiveImport,
    replaceBankMapping,
    retryImport,
    saveActiveImport,
    saveBankMapping,
    saveImport,
    validImportId,
} from '../Service/StatementImport';
import type { ColumnMapping, GenericStatementDraft, MarkedTableArea } from '../Service/StatementParsers/GenericStatementLayout';
import { parseGenericStatement } from '../Service/StatementParsers/GenericStatement';
import { buildSavedMappingPayload, matchSavedMappings } from '../Service/StatementParsers/SavedMapping';
import { normalizeCurrency } from '../Utils/currency';
import { sameSourceLine, sourceRowPosition } from '../Service/StatementPageGeometry';
import { combineRecoveredRows, replaceMappedPages, rowPage } from '../Service/StatementReview';
import type { StatementExtraction, StatementPdfSession } from '../Service/PdfStatement';
import DashboardShell, { DashboardSessionProps } from './DashboardShell';
import StatementColumnMapping, { MappedStatement } from './StatementColumnMapping';
import ImportHistory from './StatementImport/ImportHistory';
import ImportPages, { SourcePageDialog } from './StatementImport/ImportPages';
import MarkTableDialog from './StatementImport/MarkTableDialog';
import ImportResultView, { ResultMappingAction } from './StatementImport/ImportResult';
import ImportUpload from './StatementImport/ImportUpload';
import StatementImportDialog from './StatementImportDialog';
import StatementImportReview from './StatementImportReview';
import {
    ConfirmedRow,
    ImportConfirmation,
    ImportEnvelope,
    ImportResult,
    ParsedStatement,
    RecoveredRow,
    SavedBankMapping,
    SavedMappingPayload,
    StatementPage,
    StatementReadProgress,
    StatementRow,
} from './Types/StatementImport';
import { Bank } from './Types/Type';
import './StatementImport.css';

const IMPORT_ROUTE = '/dashboard/import';
const MAX_PDF_BYTES = 10 * 1024 * 1024;

interface MarkedPageMapping {
    area: MarkedTableArea;
    columns: string[];
    mapping: ColumnMapping;
    parsed?: Omit<ParsedStatement, 'statementHash'>;
}

interface PendingMappingState {
    payload: SavedMappingPayload;
    matchedMappingId?: string;
    matchedSignature?: string;
    shifted?: boolean;
    modified: boolean;
}

function tableColumns(draft: GenericStatementDraft) {
    return draft.layouts[0].columns.map(column => column.label.trim().toLowerCase());
}

function sameColumns(a: string[], b: string[]) {
    return a.length === b.length && a.every((column, index) => column === b[index]);
}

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
    const [savedMappings, setSavedMappings] = useState<SavedBankMapping[]>([]);
    const [deletingMappingId, setDeletingMappingId] = useState('');
    const [uploadMappingError, setUploadMappingError] = useState('');

    // Local PDF reading state
    const [file, setFile] = useState<File | null>(null);
    const [password, setPassword] = useState('');
    const [protectedPdf, setProtectedPdf] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [reading, setReading] = useState(false);
    const [progress, setProgress] = useState<StatementReadProgress | null>(null);
    const [pdfPages, setPdfPages] = useState<StatementPage[]>([]);
    const [sourcePage, setSourcePage] = useState<number>();
    const [markingPage, setMarkingPage] = useState<number>();

    // Parsed statement & column mapping state
    const [statement, setStatement] = useState<ParsedStatement | null>(null);
    const [manualBase, setManualBase] = useState<ParsedStatement>();
    const [recoveredRows, setRecoveredRows] = useState<RecoveredRow[]>([]);
    const [reviewedPages, setReviewedPages] = useState<Set<number>>(new Set());
    const [markedMappings, setMarkedMappings] = useState(new Map<number, MarkedPageMapping>());
    const [markedDraft, setMarkedDraft] = useState<{ area: MarkedTableArea; draft: GenericStatementDraft; initial: MappedStatement }>();
    const [columnDraft, setColumnDraft] = useState<{
        draft: GenericStatementDraft;
        hash: string;
        selection: MappedStatement;
    } | null>(null);
    const [mappingOpen, setMappingOpen] = useState(false);
    const [mappingVersion, setMappingVersion] = useState(0);
    const [mappingNotice, setMappingNotice] = useState('');
    const [pendingMapping, setPendingMapping] = useState<PendingMappingState | null>(null);
    const [refresh, setRefresh] = useState(0);

    // Submission & result state
    const [result, setResult] = useState<ImportResult | null>(null);
    const [resultMapping, setResultMapping] = useState<(ResultMappingAction & { importId: string }) | null>(null);
    const [excluded, setExcluded] = useState<number>();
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
    const pdfSession = useRef<StatementPdfSession>();
    const mountedRef = useRef(false);
    const checkingActiveRef = useRef(true);

    const savedBank = banks.find(bank => bank._id === bankId);
    const bankCurrency = normalizeCurrency(savedBank?.currency);
    const hasUnconfirmedDraft = Boolean((statement || columnDraft || pdfPages.length) && !attempt);

    const backNavigation = useBlocker(({ historyAction, currentLocation, nextLocation }) => (
        hasUnconfirmedDraft
        && historyAction === 'POP'
        && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search)
    ));

    const reviewStatement = useMemo(() => {
        const base = statement ?? (recoveredRows.length || markedMappings.size ? manualBase : undefined);
        if (!base) return null;
        const mapped = new Map([...markedMappings].map(([page, marked]) => [page, marked.parsed]));
        return combineRecoveredRows(replaceMappedPages(base, mapped, pdfPages), recoveredRows, pdfPages, reviewedPages);
    }, [statement, manualBase, markedMappings, recoveredRows, pdfPages, reviewedPages]);
    const envelope = useMemo<ImportEnvelope | null>(() => (
        reviewStatement ? {
            bankId,
            statementHash: reviewStatement.statementHash,
            parserId: reviewStatement.parserId,
            parserVersion: reviewStatement.parserVersion,
            currency: bankCurrency,
            statementFrom: reviewStatement.statementFrom,
            statementTo: reviewStatement.statementTo,
        } : null
    ), [bankId, bankCurrency, reviewStatement]);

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
        if (!bankId || !banks.some(bank => bank._id === bankId)) {
            setSavedMappings([]);
            setUploadMappingError('');
            return;
        }
        const controller = new AbortController();
        setUploadMappingError('');
        listBankMappings(bankId, controller.signal)
            .then(value => {
                if (!controller.signal.aborted) setSavedMappings(value);
            })
            .catch(() => {
                if (!controller.signal.aborted) setSavedMappings([]);
            });
        return () => controller.abort();
    }, [bankId, banks]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            extractionRef.current?.abort();
            void pdfSession.current?.close();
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

    function closePdf() {
        void pdfSession.current?.close();
        pdfSession.current = undefined;
        setPdfPages([]);
        setSourcePage(undefined);
        setMarkingPage(undefined);
        setMarkedDraft(undefined);
        setMarkedMappings(new Map());
        setManualBase(undefined);
        setRecoveredRows([]);
        setReviewedPages(new Set());
    }

    function clearDraft() {
        extractionRef.current?.abort();
        closePdf();
        setFile(null);
        setPassword('');
        setProtectedPdf(false);
        setShowPassword(false);
        setStatement(null);
        setColumnDraft(null);
        setMappingOpen(false);
        setMappingNotice('');
        setPendingMapping(null);
        setResultMapping(null);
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
        setShowPassword(false);
        setProtectedPdf(false);
    }

    function applyExtraction(
        extraction: StatementExtraction,
        keepMapping: boolean,
        availableMappings: SavedBankMapping[] = savedMappings,
    ) {
        setPdfPages(pdfSession.current ? extraction.pages : []);
        setManualBase(extraction.manualStatement);
        setError(extraction.error ?? '');
        let parsed = extraction.statement;
        if (extraction.draft) {
            const { draft } = extraction;
            const layoutIndex = extraction.layoutIndex ?? 0;
            let selection = { layoutIndex, mapping: draft.layouts[layoutIndex].mapping };
            if (!keepMapping) {
                const bankName = savedBank?.name ?? 'this bank';
                const matched = matchSavedMappings(draft, availableMappings, bankCurrency);
                if (matched.status === 'matched' && (!parsed || parsed.parserId === 'generic-text-statement')) {
                    parsed = matched.statement;
                    selection = { layoutIndex: matched.layoutIndex, mapping: matched.saved.mapping };
                    setMappingNotice(
                        matched.shifted
                            ? `Saved mapping applied for ${bankName} (minor column alignment shift matched).`
                            : `Saved mapping applied for ${bankName}.`,
                    );
                    setPendingMapping({
                        payload: buildSavedMappingPayload(draft.layouts[matched.layoutIndex], matched.saved.mapping),
                        matchedMappingId: matched.saved._id,
                        matchedSignature: matched.saved.signature,
                        shifted: matched.shifted,
                        modified: matched.shifted,
                    });
                } else if (matched.status === 'ambiguous' && !parsed) {
                    setMappingNotice(matched.reason);
                    setPendingMapping(null);
                } else if (!parsed && availableMappings.length > 0) {
                    setMappingNotice(`Saved mappings for ${bankName} did not fit this statement layout. Confirm the columns below.`);
                    setPendingMapping(null);
                } else {
                    setMappingNotice('');
                    setPendingMapping(null);
                }
            } else if (columnDraft) {
                const prior = columnDraft.draft.layouts[columnDraft.selection.layoutIndex];
                const sameLayout = draft.layouts.findIndex(layout => (
                    layout.columns.length === prior.columns.length && layout.columns.every(
                        (column, index) => column.label.toLowerCase() === prior.columns[index].label.toLowerCase(),
                    )
                ));
                if (sameLayout >= 0) {
                    selection = { layoutIndex: sameLayout, mapping: columnDraft.selection.mapping };
                    try {
                        parsed = parseGenericStatement(draft, sameLayout, selection.mapping, bankCurrency);
                    } catch {
                        // A changed page can require matching the columns again.
                    }
                }
            }
            setColumnDraft({ draft, hash: extraction.statementHash, selection });
        } else {
            setColumnDraft(null);
            if (!keepMapping) {
                setMappingNotice('');
                setPendingMapping(null);
            }
        }
        setStatement(parsed ? { ...parsed, statementHash: extraction.statementHash } : null);
        setMappingOpen(Boolean(extraction.draft && !parsed && (!keepMapping || !markedMappings.size)));
    }

    async function handleReadPdf(event: FormEvent) {
        event.preventDefault();
        if (!file || !savedBank || extractionRef.current || (protectedPdf && !password)) return;

        const controller = new AbortController();
        extractionRef.current = controller;
        setReading(true);
        setProgress(null);
        setError('');

        try {
            const pdf = await import('../Service/PdfStatement');
            try {
                const mappingsPromise = listBankMappings(savedBank._id, controller.signal).catch(() => savedMappings);
                const [{ extraction, session }, bankMappings] = await Promise.all([
                    pdf.readPdfStatement(file, password, controller.signal, setProgress, bankCurrency),
                    mappingsPromise,
                ]);
                if (controller.signal.aborted) {
                    void session?.close();
                    return;
                }

                setSavedMappings(bankMappings);
                pdfSession.current = session;
                applyExtraction(extraction, false, bankMappings);
                if (extraction.error && !session) return;
                setFile(null);
                setPassword('');
                setShowPassword(false);
                setProtectedPdf(false);
            } catch (cause) {
                if (controller.signal.aborted) return;
                if (cause instanceof pdf.StatementPasswordError) {
                    setProtectedPdf(true);
                    setPassword('');
                    requestAnimationFrame(() => passwordRef.current?.focus());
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

    async function retryPage(page: number, rotate: boolean) {
        const session = pdfSession.current;
        if (!session || extractionRef.current || requestInProgress.current) return;
        const controller = new AbortController();
        extractionRef.current = controller;
        setReading(true);
        setProgress(null);
        try {
            const extraction = await session.retry(page, rotate, controller.signal, setProgress);
            if (!controller.signal.aborted) {
                markPageReviewed(page, false);
                applyExtraction(extraction, true);
                const marked = markedMappings.get(page);
                if (marked) {
                    let parsed: MarkedPageMapping['parsed'];
                    if (extraction.manualStatement) try {
                        const draft = session.mapTable(marked.area, marked.parsed ?? extraction.statement);
                        if (sameColumns(tableColumns(draft), marked.columns)) parsed = parseGenericStatement(draft, 0, marked.mapping, bankCurrency);
                    } catch {
                        // The page stays pending until its table is mapped again or excluded.
                    }
                    setMarkedMappings(current => new Map(current).set(page, { ...marked, parsed }));
                }
            }
        } catch {
            if (!controller.signal.aborted) setError('This page could not be read. Try again or check the original PDF.');
        } finally {
            extractionRef.current = undefined;
            setReading(false);
            setProgress(null);
        }
    }

    function excludePage(page: number, exclude: boolean) {
        if (!pdfSession.current || extractionRef.current || requestInProgress.current) return;
        markPageReviewed(page, false);
        applyExtraction(pdfSession.current.exclude(page, exclude), true);
    }

    function markPageReviewed(page: number, reviewed: boolean) {
        setReviewedPages(current => {
            if (reviewed === current.has(page)) return current;
            const next = new Set(current);
            if (reviewed) next.add(page);
            else next.delete(page);
            return next;
        });
    }

    function openMarkedTable(page: number) {
        setSourcePage(undefined);
        setMarkingPage(page);
    }

    function chooseMarkedArea(area: MarkedTableArea) {
        if (!pdfSession.current || !manualBase) return 'Open the statement before marking its table.';
        try {
            const previous = markedMappings.get(area.page);
            const draft = pdfSession.current.mapTable(area, previous?.parsed ?? statement ?? undefined);
            const layoutIndex = 0;
            const savedMatch = !previous ? matchSavedMappings(draft, savedMappings, bankCurrency) : undefined;
            const mapping = previous && sameColumns(tableColumns(draft), previous.columns)
                ? previous.mapping
                : savedMatch?.status === 'matched'
                    ? savedMatch.saved.mapping
                    : draft.layouts[layoutIndex].mapping;
            if (savedMatch?.status === 'matched') {
                setMappingNotice(`Pre-filled from saved mapping for ${savedBank?.name ?? 'this bank'}.`);
            }
            setMarkedDraft({ area, draft, initial: { layoutIndex, mapping } });
            setMarkingPage(undefined);
            return undefined;
        } catch (cause) {
            return cause instanceof Error ? cause.message : 'Could not identify columns in this area.';
        }
    }

    function restoreAutomaticTable(page: number) {
        setMarkedMappings(current => {
            const next = new Map(current);
            next.delete(page);
            return next;
        });
        markPageReviewed(page, false);
    }

    function redactRow(row: StatementRow): StatementRow {
        const session = pdfSession.current;
        if (!session) return row;
        return { ...row, description: session.redact(row.description), reference: row.reference && session.redact(row.reference) };
    }

    function recoverRow(entry: RecoveredRow) {
        const pageNumber = rowPage(entry.row.sourceRowId);
        const page = pdfPages.find(item => item.page === pageNumber);
        if (!manualBase || !page || page.status === 'excluded') return 'Include this page before adding a transaction.';
        const occupied = (reviewStatement?.rows ?? []).some(row => {
            if (rowPage(row.sourceRowId) !== pageNumber) return false;
            const position = reviewStatement?.evidence?.[row.sourceRowId]?.position ?? sourceRowPosition(row.sourceRowId);
            return position && sameSourceLine(position, entry.position, page.rotation);
        });
        if (occupied) return 'This line is already in the review. Edit that transaction from the review table.';
        setRecoveredRows(current => [...current, { ...entry, row: redactRow(entry.row) }]);
        markPageReviewed(pageNumber, false);
        setMappingOpen(false);
        setError('');
        setSourcePage(undefined);
        return undefined;
    }

    function editRecoveredRow(row: StatementRow, runningPaise?: number) {
        setRecoveredRows(current => current.map(entry => entry.row.sourceRowId === row.sourceRowId
            ? { ...entry, row: redactRow(row), runningPaise } : entry));
    }

    function removeRecoveredRow(sourceRowId: string) {
        setRecoveredRows(current => current.filter(entry => entry.row.sourceRowId !== sourceRowId));
        markPageReviewed(rowPage(sourceRowId), false);
    }

    function openImport(id: string, exclusion?: number) {
        setExcluded(exclusion);
        setResultError('');
        navigate(`${IMPORT_ROUTE}?importId=${id}`);
    }

    async function sendConfirmation(body: ImportConfirmation, exclusion?: number) {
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
            const confirmedMapping = pendingMapping;
            closePdf();
            setStatement(null);
            setColumnDraft(null);
            setMappingNotice('');
            setPendingMapping(null);
            setAttempt(null);
            setResult(saved);
            setResultMapping(confirmedMapping ? {
                importId: saved.importId,
                bankId: saved.bankId,
                payload: confirmedMapping.payload,
                matchedMappingId: confirmedMapping.matchedMappingId,
                matchedSignature: confirmedMapping.matchedSignature,
                modified: confirmedMapping.modified,
                busy: false,
                error: '',
                statusMessage: '',
            } : null);
            openImport(saved.importId, exclusion);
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
                closePdf();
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

    async function handleDeleteUploadMapping(mappingId: string) {
        if (!savedBank || deletingMappingId) return;
        setDeletingMappingId(mappingId);
        setUploadMappingError('');
        try {
            await deleteBankMapping(savedBank._id, mappingId);
            setSavedMappings(current => current.filter(item => item._id !== mappingId));
        } catch (cause) {
            setUploadMappingError(errorMessage(cause));
        } finally {
            setDeletingMappingId('');
        }
    }

    async function handleSaveResultMapping() {
        if (!resultMapping || resultMapping.busy) return;
        const target = resultMapping;
        setResultMapping(current => current ? { ...current, busy: true, error: '', statusMessage: '' } : null);
        try {
            const saved = await saveBankMapping(target.bankId, target.payload);
            setSavedMappings(current => [saved, ...current.filter(item => item._id !== saved._id)]);
            setResultMapping(current => current ? {
                ...current,
                busy: false,
                savedMapping: saved,
                matchedMappingId: saved._id,
                matchedSignature: saved.signature,
                modified: false,
                statusMessage: 'Saved column mapping for this bank.',
            } : null);
        } catch (cause) {
            setResultMapping(current => current ? { ...current, busy: false, error: errorMessage(cause) } : null);
        }
    }

    async function handleReplaceResultMapping(mappingId: string) {
        if (!resultMapping || resultMapping.busy) return;
        const target = resultMapping;
        setResultMapping(current => current ? { ...current, busy: true, error: '', statusMessage: '' } : null);
        try {
            const saved = await replaceBankMapping(target.bankId, mappingId, target.payload);
            setSavedMappings(current => [saved, ...current.filter(item => item._id !== saved._id)]);
            setResultMapping(current => current ? {
                ...current,
                busy: false,
                savedMapping: saved,
                matchedMappingId: saved._id,
                matchedSignature: saved.signature,
                modified: false,
                statusMessage: 'Updated saved column mapping for this bank.',
            } : null);
        } catch (cause) {
            setResultMapping(current => current ? { ...current, busy: false, error: errorMessage(cause) } : null);
        }
    }

    async function handleDeleteResultMapping(mappingId: string) {
        if (!resultMapping || resultMapping.busy) return;
        const target = resultMapping;
        setResultMapping(current => current ? { ...current, busy: true, error: '', statusMessage: '' } : null);
        try {
            await deleteBankMapping(target.bankId, mappingId);
            setSavedMappings(current => current.filter(item => item._id !== mappingId));
            setResultMapping(current => current ? {
                ...current,
                busy: false,
                savedMapping: undefined,
                matchedMappingId: undefined,
                matchedSignature: undefined,
                modified: true,
                statusMessage: 'Removed saved column mapping for this bank.',
            } : null);
        } catch (cause) {
            setResultMapping(current => current ? { ...current, busy: false, error: errorMessage(cause) } : null);
        }
    }

    function reviewAffectedRows(rows: StatementRow[], current: ImportResult) {
        setStatement({
            parserId: current.parserId,
            parserVersion: current.parserVersion,
            statementHash: current.statementHash,
            currency: current.currency,
            detectedCurrency: current.currency ?? bankCurrency,
            statementFrom: current.statementFrom,
            statementTo: current.statementTo,
            reconciled: false,
            rows,
            issues: [{ page: 1, message: 'These previously confirmed rows need a new duplicate review.' }],
        });
        setBankId(current.bankId);
        navigate(IMPORT_ROUTE);
    }

    const stage = importId ? 'Result' : statement || columnDraft || pdfPages.length ? 'Review' : 'Upload';
    const currentResult = result?.importId === importId ? result : null;
    const recoveredCounts = new Map<number, number>();
    for (const { row } of recoveredRows) {
        const page = rowPage(row.sourceRowId);
        recoveredCounts.set(page, (recoveredCounts.get(page) ?? 0) + 1);
    }
    const statementPages = pdfPages.map(page => {
        if (page.status === 'excluded') return page;
        const marked = markedMappings.get(page.page);
        if (marked) return { ...page, status: marked.parsed ? 'read' as const : 'needs-review' as const };
        if (reviewedPages.has(page.page)) return { ...page, status: 'read' as const };
        if (page.status === 'read' && !statement?.rows.some(row => rowPage(row.sourceRowId) === page.page && row.amountDate && row.amount > 0)) {
            return { ...page, status: 'needs-review' as const };
        }
        return page;
    });
    const tablePage = statementPages.find(page => page.page === markingPage);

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
                                excluded={excluded}
                                retrying={busy}
                                mappingAction={resultMapping?.importId === currentResult.importId ? resultMapping : null}
                                onSaveMapping={() => void handleSaveResultMapping()}
                                onReplaceMapping={mappingId => void handleReplaceResultMapping(mappingId)}
                                onDeleteMapping={mappingId => void handleDeleteResultMapping(mappingId)}
                                onRetry={retryUnfinished}
                                onNew={() => {
                                    clearDraft();
                                    navigate(IMPORT_ROUTE);
                                }}
                                onReview={rows => reviewAffectedRows(rows, currentResult)}
                            />
                        ) : (
                            !resultError && <p role="status">Loading import result…</p>
                        )}
                    </>
                ) : (reviewStatement && envelope) || columnDraft || pdfPages.length > 0 ? (
                    <>
                        {pdfPages.length > 0 && (
                            <ImportPages
                                pages={statementPages}
                                reading={reading}
                                progress={progress}
                                locked={busy || Boolean(attempt) || Boolean(markedDraft)}
                                reviewedPages={reviewedPages}
                                recoveredCounts={recoveredCounts}
                                onOpenPage={setSourcePage}
                                onRetry={(page, rotate) => void retryPage(page, rotate)}
                                onExclude={excludePage}
                                onMarkReviewed={markPageReviewed}
                                onCancelReading={() => extractionRef.current?.abort()}
                                markedPages={new Set(markedMappings.keys())}
                                onMarkTable={manualBase ? openMarkedTable : undefined}
                                onRestoreTable={restoreAutomaticTable}
                            />
                        )}
                        {error && (!reviewStatement || mappingOpen) && <div role="alert" className="import-warning">{error}</div>}
                        {!reviewStatement && !markedDraft && !mappingOpen && (
                            <button className="dashboard-secondary" type="button" onClick={() => confirmNavigation(() => {})}>
                                Back to upload
                            </button>
                        )}
                        {markedDraft ? (
                            <StatementColumnMapping
                                key={`marked-${markedDraft.area.page}`}
                                draft={markedDraft.draft}
                                initial={markedDraft.initial}
                                currency={bankCurrency}
                                notice={mappingNotice}
                                onCancel={() => setMarkedDraft(undefined)}
                                onApply={(parsed, selection) => {
                                    const { area, draft } = markedDraft;
                                    setMarkedMappings(current => new Map(current).set(area.page, {
                                        area, parsed, mapping: selection.mapping, columns: tableColumns(draft),
                                    }));
                                    setPendingMapping(current => ({
                                        payload: buildSavedMappingPayload(draft.layouts[selection.layoutIndex], selection.mapping),
                                        matchedMappingId: current?.matchedMappingId,
                                        matchedSignature: current?.matchedSignature,
                                        modified: true,
                                    }));
                                    markPageReviewed(area.page, false);
                                    setMarkedDraft(undefined);
                                    setMappingOpen(false);
                                    setMappingNotice('');
                                    setError('');
                                }}
                            />
                        ) : mappingOpen && columnDraft && (
                            <StatementColumnMapping
                                draft={columnDraft.draft}
                                initial={columnDraft.selection}
                                currency={bankCurrency}
                                notice={mappingNotice}
                                onCancel={() => (reviewStatement || pdfPages.length ? setMappingOpen(false) : confirmNavigation(() => {}))}
                                onApply={(parsed, selection) => {
                                    setStatement({ ...parsed, statementHash: columnDraft.hash });
                                    setColumnDraft({ ...columnDraft, selection });
                                    setPendingMapping(current => ({
                                        payload: buildSavedMappingPayload(columnDraft.draft.layouts[selection.layoutIndex], selection.mapping),
                                        matchedMappingId: current?.matchedMappingId,
                                        matchedSignature: current?.matchedSignature,
                                        modified: true,
                                    }));
                                    setMappingVersion(version => version + 1);
                                    setMappingOpen(false);
                                    setMappingNotice('Column mapping confirmed. Save it for this bank after importing.');
                                }}
                            />
                        )}
                        {columnDraft && !markedDraft && !mappingOpen && !reviewStatement && (
                            <button className="dashboard-secondary" type="button" onClick={() => setMappingOpen(true)}>Match statement columns</button>
                        )}
                        {reviewStatement && envelope && (
                            <div hidden={mappingOpen || Boolean(markedDraft)}>
                                {busy && <p className="import-progress" role="status">Importing transactions…</p>}
                                {error && <div role="alert" className="import-warning">{error}</div>}
                                {conflictId && (
                                    <button
                                        type="button"
                                        className="dashboard-secondary"
                                        onClick={() => confirmNavigation(() => openImport(conflictId))}
                                    >
                                        View running import
                                    </button>
                                )}
                                {attempt && !busy && (
                                    <div className="import-actions">
                                        <button
                                            type="button"
                                            className="dashboard-secondary"
                                            onClick={() => void recoverByRequestId()}
                                        >
                                            Check import status
                                        </button>
                                        <button
                                            type="button"
                                            className="dashboard-primary"
                                            onClick={() => void sendConfirmation(attempt, excluded)}
                                        >
                                            Retry same request
                                        </button>
                                    </div>
                                )}
                                {columnDraft && !busy && !attempt && !reading && (
                                    <div className="import-actions import-mapping-actions">
                                        {mappingNotice && <p className="import-saved-notice" role="status">{mappingNotice}</p>}
                                        <button
                                            type="button"
                                            className="dashboard-secondary"
                                            onClick={() => setMappingOpen(true)}
                                        >
                                            Adjust columns
                                        </button>
                                    </div>
                                )}
                                <StatementImportReview
                                    statement={reviewStatement}
                                    envelope={envelope}
                                    bankName={savedBank?.name ?? currentResult?.bankName ?? 'Saved bank'}
                                    key={mappingVersion}
                                    refresh={refresh}
                                    locked={busy || reading || Boolean(attempt)}
                                    pagesPending={statementPages.some(page => page.status === 'needs-review')}
                                    excludedPages={statementPages.filter(page => page.status === 'excluded').map(page => page.page)}
                                    hasScannedPages={statementPages.some(page => page.source !== 'native' && page.status !== 'excluded')}
                                    onOpenPage={pdfSession.current ? setSourcePage : undefined}
                                    onEditRecovered={recoveredRows.length ? editRecoveredRow : undefined}
                                    onRemoveRecovered={recoveredRows.length ? removeRecoveredRow : undefined}
                                    onBack={() => confirmNavigation(() => {})}
                                    onCancel={() => confirmNavigation(() => navigate('/dashboard'))}
                                    onConfirm={(rows: ConfirmedRow[], count: number) => {
                                        setExcluded(count);
                                        void sendConfirmation({ ...envelope, requestId: crypto.randomUUID(), rows }, count);
                                    }}
                                />
                            </div>
                        )}
                    </>
                ) : (
                    <ImportUpload
                        banks={banks}
                        bankId={bankId}
                        loadingBanks={loadingBanks}
                        bankError={bankError}
                        savedMappings={savedMappings}
                        deletingMappingId={deletingMappingId}
                        mappingError={uploadMappingError}
                        file={file}
                        password={password}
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
                                setSavedMappings([]);
                            }
                        }}
                        onDeleteMapping={mappingId => void handleDeleteUploadMapping(mappingId)}
                        onRetryBanks={() => setBankReload(value => value + 1)}
                        onChooseFiles={chooseFiles}
                        onClearDraft={clearDraft}
                        onPasswordChange={value => {
                            setPassword(value);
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

                {sourcePage !== undefined && pdfSession.current && (
                    <SourcePageDialog key={sourcePage} page={sourcePage} pdf={pdfSession.current} currency={bankCurrency}
                        onRecover={manualBase && pdfPages.some(page => page.page === sourcePage && page.status !== 'excluded') ? recoverRow : undefined}
                        onMarkTable={manualBase && pdfPages.some(page => page.page === sourcePage && page.status !== 'excluded')
                            ? () => openMarkedTable(sourcePage) : undefined}
                        onClose={() => setSourcePage(undefined)} />
                )}
                {tablePage && pdfSession.current && (
                    <MarkTableDialog key={tablePage.page} page={tablePage} pdf={pdfSession.current}
                        initial={markedMappings.get(tablePage.page)?.area} onApply={chooseMarkedArea}
                        onClose={() => setMarkingPage(undefined)} />
                )}
                {(discardAction || backNavigation.state === 'blocked') && (
                    <StatementImportDialog
                        title="Discard this review?"
                        onCancel={() => {
                            setDiscardAction(null);
                            backNavigation.reset?.();
                        }}
                    >
                        <p>Your selections and edits for this statement will be lost.</p>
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
