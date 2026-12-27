import { getDocument, GlobalWorkerOptions, OPS, PasswordException, PasswordResponses, type PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { DEFAULT_OCR_LANGUAGE, type OcrLanguage, type PagePosition, type ParsedStatement, type PositionedText, type StatementPage, type StatementReadProgress } from '../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../Utils/currency';
import { prepareStatement, StatementTableError } from './StatementParsers';
import { countTransactionLines, hasTransactionLine, mergeScanText, PageRasterSurface, retainScanLocators, shouldRunInitialScan } from './StatementParsers/ScanLayout';
export { shouldRunInitialScan, type PageRasterSurface };
import { currencyMismatchMessage } from './StatementParsers/GenericStatement';
import { groupLines, lineText, statementMetadata } from './StatementParsers/StatementText';
import { GenericStatementDraft, hasColumnHeader, MarkedTableArea, markedHeaderOptions, markedTableDraft } from './StatementParsers/GenericStatementLayout';
import { originalPagePosition, PageBounds, renderStatementPage } from './StatementPageGeometry';

GlobalWorkerOptions.workerSrc = workerUrl;

export const maxPdfBytes = 10 * 1024 * 1024;
const maximumPages = 100;
const maximumTextItems = 150_000;
const timeoutMs = 60_000;
const scanTimeoutMs = 45_000;

type ReportProgress = (progress: StatementReadProgress) => void;
type PageContent = {
    page: PDFPageProxy;
    native: PositionedText[];
    normalized: PositionedText[];
    scan?: PositionedText[];
    rotation: number;
    width: number;
    excluded: boolean;
    hasRaster: boolean;
    attemptedScan: boolean;
};

export type StatementExtraction = ReturnType<typeof prepareStatement> & {
    statementHash: string;
    pages: StatementPage[];
    manualStatement?: ParsedStatement;
    error?: string;
};

export interface StatementPdfSession {
    retry(page: number, rotate: boolean, signal: AbortSignal, report: ReportProgress): Promise<StatementExtraction>;
    exclude(page: number, excluded: boolean): StatementExtraction;
    render(page: number, canvas: HTMLCanvasElement, signal: AbortSignal): Promise<(position: PagePosition) => PagePosition>;
    tableHeaders(page: number, bounds: PageBounds): { position: PagePosition; label: string }[];
    mapTable(area: MarkedTableArea, previous?: Pick<ParsedStatement, 'evidence'>): GenericStatementDraft;
    redact(text: string): string;
    close(): Promise<void>;
}

export class StatementPasswordError extends Error {
    constructor(readonly incorrect: boolean) {
        super(incorrect ? 'Incorrect PDF password. Please try again.' : 'This statement is password-protected. Enter its PDF password.');
    }
}

function interruptible<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
}

function normalizeNative(items: PositionedText[], page: PDFPageProxy, rotation: number) {
    const viewport = page.getViewport({ scale: 1, rotation });
    return items.map(item => {
        const [x, top] = viewport.convertToViewportPoint(item.x, item.y);
        return { ...item, x, y: viewport.height - top, source: 'native' as const };
    });
}

async function extractNative(page: PDFPageProxy, countItem: () => void) {
    const reader = page.streamTextContent().getReader();
    const items: PositionedText[] = [];
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return items;
            for (const item of value.items) {
                if (!('str' in item) || !item.str.trim()) continue;
                countItem();
                const [a, b, , , x, y] = item.transform;
                const scale = Math.hypot(a, b) || 1;
                const midX = x + (a * item.width / 2 - b * item.height / 3) / scale;
                const midY = y + (b * item.width / 2 + a * item.height / 3) / scale;
                items.push({
                    text: item.str, page: page.pageNumber, x, y, width: item.width, height: item.height,
                    position: originalPagePosition(page, midX, midY),
                });
            }
        }
    } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

async function inspectPageSurface(page: PDFPageProxy): Promise<PageRasterSurface> {
    const operators = await page.getOperatorList();
    const [left, bottom, right, top] = page.view;
    const stack: { transform: number[]; textMode: number }[] = [];
    let transform = [1, 0, 0, 1];
    let textMode = 0;
    let visibleTextOps = 0;
    let hiddenTextOps = 0;
    let hasRaster = false;
    function applyMatrix([a, b, c, d]: number[]) {
        const [x1, y1, x2, y2] = transform;
        transform = [x1 * a + x2 * b, y1 * a + y2 * b, x1 * c + x2 * d, y1 * c + y2 * d];
    }
    for (let index = 0; index < operators.fnArray.length; index++) {
        const kind = operators.fnArray[index];
        const args = operators.argsArray[index];
        if (kind === OPS.save || kind === OPS.paintFormXObjectBegin) {
            stack.push({ transform, textMode });
            if (kind === OPS.paintFormXObjectBegin && Array.isArray(args?.[0])) applyMatrix(args[0]);
        } else if (kind === OPS.restore || kind === OPS.paintFormXObjectEnd) {
            const saved = stack.pop();
            transform = saved?.transform ?? [1, 0, 0, 1];
            textMode = saved?.textMode ?? 0;
        } else if (kind === OPS.transform) {
            applyMatrix(args);
        } else if (kind === OPS.setTextRenderingMode) {
            textMode = typeof args?.[0] === 'number' ? args[0] : 0;
        } else if (
            kind === OPS.showText
            || kind === OPS.showSpacedText
            || kind === OPS.nextLineShowText
            || kind === OPS.nextLineSetSpacingShowText
        ) {
            if (textMode === 3) hiddenTextOps++;
            else visibleTextOps++;
        } else if (
            !hasRaster
            && (kind === OPS.paintImageXObject || kind === OPS.paintInlineImageXObject || kind === OPS.paintImageMaskXObject)
        ) {
            const [width, height] = kind === OPS.paintImageXObject ? [args[1], args[2]] : [args[0]?.width, args[0]?.height];
            const [a, b, c, d] = transform;
            // Image pixel dimensions alone would mistake high-resolution logos for scanned tables.
            const drawnWidth = Math.hypot(a, b);
            const drawnHeight = Math.hypot(c, d);
            hasRaster = width >= 300 && height >= 150 && drawnWidth >= (right - left) / 3
                && (drawnHeight >= 65 || Math.abs(a * d - b * c) >= (right - left) * (top - bottom) / 12);
        }
    }
    return { hasRaster, hasHiddenText: hiddenTextOps > visibleTextOps };
}

export async function readPdfStatement(
    file: File,
    password: string,
    signal: AbortSignal,
    report: ReportProgress,
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
    ocrLanguage: OcrLanguage = DEFAULT_OCR_LANGUAGE,
): Promise<{ extraction: StatementExtraction; session?: StatementPdfSession }> {
    if (file.size > maxPdfBytes) throw new Error('Choose a PDF that is 10 MiB or smaller.');
    if (!file.size) throw new Error('The selected file is empty.');
    signal.throwIfAborted();
    const data = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    if (!/%PDF-\d\.\d/.test(new TextDecoder('ascii').decode(data.subarray(0, 1024)))) {
        throw new Error('This file does not contain a valid PDF.');
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const statementHash = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    signal.throwIfAborted();

    const task = getDocument({
        data, password, enableXfa: false, disableFontFace: true, useSystemFonts: false,
        useWasm: false, useWorkerFetch: false, isOffscreenCanvasSupported: false,
        maxImageSize: 24_000_000,
    });
    const lifetime = new AbortController();
    const close = async () => {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        await task.destroy().catch(() => {});
    };
    let retainSession = false;
    let ocr: ReturnType<typeof import('./StatementOcr')['createStatementOcr']> | undefined;
    try {
        const pdf = await interruptible(task.promise, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
        if (pdf.numPages > maximumPages) throw new Error('Choose a statement with at most 100 pages.');
        const contents: PageContent[] = [];
        let textItems = 0;
        let details = statementMetadata([]);

        function tableItems(number: number) {
            const content = contents[number - 1];
            if (!content || content.excluded) throw new Error('Include this page before marking its table.');
            return content.scan ?? content.normalized;
        }

        async function scan(
            page: PDFPageProxy, content: PageContent, dpi: number, requestSignal: AbortSignal, progress: ReportProgress,
        ) {
            const scanSignal = AbortSignal.any([requestSignal, lifetime.signal, AbortSignal.timeout(scanTimeoutMs)]);
            const update = (fraction?: number) => progress({ page: page.pageNumber, total: pdf.numPages, phase: 'ocr', fraction });
            update();
            try {
                const module = await interruptible(import('./StatementOcr'), scanSignal);
                ocr ??= module.createStatementOcr(ocrLanguage);
                const scanned = await ocr.recognize(page, content.rotation, dpi, scanSignal, update);
                if (scanned.length > 10_000) throw new Error('Too many text items on this scan');
                return mergeScanText(normalizeNative(content.native, page, content.rotation), scanned, targetCurrency);
            } catch {
                requestSignal.throwIfAborted();
                lifetime.signal.throwIfAborted();
                return undefined;
            }
        }

        function analyze(): StatementExtraction {
            const tokens = contents.map(content => content.excluded ? [] : content.scan ?? content.normalized);
            const pages: StatementPage[] = contents.map((content, index) => {
                const source = content.attemptedScan ? (content.native.length ? 'mixed' : 'ocr') : 'native';
                let status: StatementPage['status'] = 'needs-review';
                if (content.excluded) status = 'excluded';
                else if (!content.attemptedScan || content.scan !== undefined) {
                    if (hasTransactionLine(tokens[index], targetCurrency)) status = 'read';
                    else if (groupLines(tokens[index]).some(line => /^(?:no transactions(?: found| to display| in this period)?|no activity)[.!]?$/i.test(lineText(line)))) {
                        status = 'no-transactions';
                    }
                }
                return { page: index + 1, source, status, rotation: content.rotation };
            });
            details = statementMetadata(contents.flatMap(({ normalized, scan }) => groupLines(scan ?? normalized).map(lineText)));
            if (details.metadata.detectedCurrency && details.metadata.detectedCurrency !== targetCurrency) {
                return { statementHash, pages, error: currencyMismatchMessage(details.metadata.detectedCurrency, targetCurrency) };
            }
            const manualStatement: ParsedStatement = {
                ...details.metadata,
                currency: targetCurrency,
                statementHash,
                parserId: 'generic-text-statement',
                parserVersion: '1',
                rows: [],
                issues: [],
                reconciled: false,
            };
            try {
                const analysis = prepareStatement(tokens, contents.map(content => content.width), targetCurrency);
                if (analysis.statement) {
                    const validPages = new Set(analysis.statement.rows.filter(row => row.amount > 0 && row.amountDate)
                        .map(row => Number(/^p(\d+)-/.exec(row.sourceRowId)?.[1])));
                    for (const item of pages) {
                        if (item.status === 'read' && !validPages.has(item.page)) item.status = 'needs-review';
                        if (
                            item.status === 'needs-review'
                            && analysis.statement.reconciled
                            && tokens[item.page - 1].length > 0
                            && !hasTransactionLine(tokens[item.page - 1], targetCurrency)
                            && !analysis.statement.issues.some(issue => issue.page === item.page)
                        ) {
                            item.status = 'no-transactions';
                        }
                    }
                }
                return { ...analysis, statementHash, pages, manualStatement };
            } catch (error) {
                if (error instanceof StatementTableError) return { statementHash, pages, manualStatement, error: error.message };
                if (error instanceof Error && (error.message.startsWith('Only INR') || error.message.startsWith('This statement uses'))) {
                    return { statementHash, pages, error: error.message };
                }
                throw error;
            }
        }

        for (let number = 1; number <= pdf.numPages; number++) {
            const pageSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
            report({ page: number, total: pdf.numPages, phase: 'text' });
            const page = await interruptible(pdf.getPage(number), pageSignal);
            try {
                const native = await interruptible(extractNative(page, () => {
                    if (++textItems > maximumTextItems) throw new Error('This PDF contains too much text. Try a smaller statement.');
                }), pageSignal);
                const rotation = page.rotate;
                const width = page.getViewport({ scale: 1, rotation }).width;
                const normalized = normalizeNative(native, page, rotation);
                const surface = !native.length
                    ? { hasRaster: true, hasHiddenText: false }
                    : await interruptible(inspectPageSurface(page), pageSignal);
                const attemptedScan = shouldRunInitialScan(
                    native.length,
                    countTransactionLines(normalized, targetCurrency),
                    hasColumnHeader(normalized),
                    surface,
                );
                const content: PageContent = {
                    page, native, normalized, rotation, width, excluded: false,
                    hasRaster: surface.hasRaster, attemptedScan,
                };
                if (attemptedScan) content.scan = await scan(page, content, 150, signal, report);
                textItems += content.scan?.length ?? 0;
                if (textItems > maximumTextItems) throw new Error('This PDF contains too much text. Try a smaller statement.');
                contents.push(content);
            } finally {
                page.cleanup();
            }
        }
        signal.throwIfAborted();

        let extraction = analyze();
        if (extraction.error?.startsWith('Only INR') || extraction.error?.startsWith('This statement uses')) {
            return { extraction };
        }
        // Tier 2 targeted fallback: if a native page with large raster images still failed Tier 1 extraction,
        // run OCR only on that failed page without disturbing already-verified native pages.
        let reranFailedPage = false;
        for (let index = 0; index < contents.length; index++) {
            const content = contents[index];
            const pageInfo = extraction.pages[index];
            if (content.excluded || content.attemptedScan || !content.hasRaster || pageInfo.status !== 'needs-review') continue;
            const pageSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
            const page = await interruptible(pdf.getPage(index + 1), pageSignal);
            try {
                content.attemptedScan = true;
                content.scan = await scan(page, content, 150, signal, report);
                textItems += content.scan?.length ?? 0;
                if (textItems > maximumTextItems) throw new Error('This PDF contains too much text. Try a smaller statement.');
                reranFailedPage = true;
            } finally {
                page.cleanup();
            }
        }
        if (reranFailedPage) {
            extraction = analyze();
            if (extraction.error?.startsWith('Only INR') || extraction.error?.startsWith('This statement uses')) {
                return { extraction };
            }
        }

        // A scan can be sideways even when the PDF page itself has no rotation metadata.
        const angles = [90, 270, 180];
        let rotationRetries = 0;
        let rotatedPage = false;
        for (const [index, content] of contents.entries()) {
            if (rotationRetries >= 12) break;
            if (!content.hasRaster || extraction.pages[index].status !== 'needs-review'
                || hasTransactionLine(content.scan ?? content.normalized, targetCurrency)) continue;

            const page = await interruptible(pdf.getPage(index + 1), AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]));
            try {
                for (const angle of angles) {
                    if (rotationRetries >= 12) break;
                    rotationRetries++;
                    const rotation = (content.rotation + angle) % 360;
                    const updated = {
                        ...content, rotation, attemptedScan: true,
                        width: page.getViewport({ scale: 1, rotation }).width,
                        normalized: normalizeNative(content.native, page, rotation),
                    };
                    const scanned = await scan(page, updated, 180, signal, report);
                    if (!scanned || !hasTransactionLine(scanned, targetCurrency)) continue;
                    textItems += scanned.length - (content.scan?.length ?? 0);
                    if (textItems > maximumTextItems) throw new Error('This PDF contains too much text. Try a smaller statement.');
                    contents[index] = { ...updated, scan: scanned };
                    angles.sort((first, second) => Number(second === angle) - Number(first === angle));
                    rotatedPage = true;
                    break;
                }
            } finally {
                page.cleanup();
            }
        }
        if (rotatedPage) {
            extraction = analyze();
            if (extraction.error?.startsWith('Only INR') || extraction.error?.startsWith('This statement uses')) return { extraction };
        }
        retainSession = true;
        return {
            extraction,
            session: {
                close,
                redact: text => details.redact(text),
                tableHeaders: (number, bounds) => markedHeaderOptions(tableItems(number), bounds, details.redact),
                mapTable: (area, previous) => {
                    const primary = contents[area.page - 1];
                    const extraPages = area.allPages
                        ? contents.flatMap((content, idx) => (
                            content.excluded || idx === area.page - 1
                                ? []
                                : [{ page: idx + 1, items: tableItems(idx + 1), rotation: content.rotation }]
                        ))
                        : [];
                    return markedTableDraft(
                        tableItems(area.page), area, primary.rotation, details, previous, primary.width, extraPages,
                    );
                },
                async retry(number, rotate, requestSignal, progress) {
                    const pageSignal = AbortSignal.any([requestSignal, lifetime.signal, AbortSignal.timeout(timeoutMs)]);
                    pageSignal.throwIfAborted();
                    const page = await interruptible(pdf.getPage(number), pageSignal);
                    const content = contents[number - 1];
                    const rotation = rotate ? (content.rotation + 90) % 360 : content.rotation;
                    const width = page.getViewport({ scale: 1, rotation }).width;
                    const updated = {
                        ...content,
                        normalized: normalizeNative(content.native, page, rotation),
                        rotation,
                        width,
                        attemptedScan: true,
                        excluded: false,
                    };
                    try {
                        updated.scan = await scan(page, updated, 220, requestSignal, progress);
                        if (updated.scan && content.scan) updated.scan = retainScanLocators(content.scan, updated.scan);
                        // Keep the earlier readable extraction if retry failed to produce a table.
                        if (updated.scan && hasTransactionLine(updated.scan, targetCurrency) || !content.scan || !hasTransactionLine(content.scan, targetCurrency)) {
                            contents[number - 1] = updated;
                        }
                        return analyze();
                    } finally {
                        ocr?.dispose();
                        ocr = undefined;
                        page.cleanup();
                    }
                },
                exclude(number, excluded) {
                    contents[number - 1].excluded = excluded;
                    return analyze();
                },
                async render(number, canvas, requestSignal) {
                    const renderSignal = AbortSignal.any([requestSignal, lifetime.signal, AbortSignal.timeout(timeoutMs)]);
                    const page = await interruptible(pdf.getPage(number), renderSignal);
                    try {
                        const viewport = await renderStatementPage(page, canvas, contents[number - 1].rotation, 1.8, renderSignal);
                        return position => {
                            const [x, y] = viewport.convertToPdfPoint(position.x * canvas.width, position.y * canvas.height);
                            return originalPagePosition(page, x, y);
                        };
                    } finally {
                        page.cleanup();
                    }
                },
            },
        };
    } catch (error) {
        if (error instanceof PasswordException) throw new StatementPasswordError(error.code === PasswordResponses.INCORRECT_PASSWORD);
        if (error instanceof Error && error.name === 'TimeoutError') throw new Error('Reading this statement took too long. Try a smaller PDF.');
        if (error instanceof Error && ['InvalidPDFException', 'UnknownErrorException', 'FormatError'].includes(error.name)) {
            throw new Error('This PDF could not be read. Download a fresh copy and try again.');
        }
        throw error;
    } finally {
        ocr?.dispose();
        ocr = undefined;
        if (!retainSession) await close();
    }
}
