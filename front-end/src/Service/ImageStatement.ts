import {
    DEFAULT_OCR_LANGUAGE,
    type OcrLanguage,
    type ParsedStatement,
    type SavedBankMapping,
    type StatementPage,
    type StatementReadProgress,
} from '../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../Utils/currency';
import { createStatementOcr } from './StatementOcr';
import { prepareStatement, StatementTableError } from './StatementParsers';
import { currencyMismatchMessage } from './StatementParsers/GenericStatement';
import type { GenericStatementDraft } from './StatementParsers/GenericStatementLayout';
import { matchSavedMappings } from './StatementParsers/SavedMapping';
import { groupLines, lineText, statementMetadata } from './StatementParsers/StatementText';
import { automaticImportProblem } from './StatementReview';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;
const TARGET_MAX_DIMENSION = 3000;

export interface ImageReadResult {
    statementHash: string;
    pages: StatementPage[];
    draft?: GenericStatementDraft;
    statement?: Omit<ParsedStatement, 'statementHash'>;
    error?: string;
    redact: (text: string) => string;
}

function hasSupportedImageSignature(head: Uint8Array): boolean {
    if (head.length < 12) return false;
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
        && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const isWebp = head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46
        && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50;
    return isPng || isJpeg || isWebp;
}

async function decodeToCanvas(blob: Blob, signal: AbortSignal): Promise<{ canvas: HTMLCanvasElement; logicalWidth: number; scale: number }> {
    const objectUrl = URL.createObjectURL(blob);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image();
            element.onload = () => resolve(element);
            element.onerror = () => reject(new Error('This image could not be decoded. Choose a PNG, JPEG, or WebP statement screenshot.'));
            element.src = objectUrl;
        });
        signal.throwIfAborted();
        const naturalWidth = img.naturalWidth;
        const naturalHeight = img.naturalHeight;
        if (!naturalWidth || !naturalHeight || naturalWidth * naturalHeight > MAX_IMAGE_PIXELS) {
            throw new Error('Expected a readable image up to 24 megapixels.');
        }

        const scale = Math.min(1, TARGET_MAX_DIMENSION / Math.max(naturalWidth, naturalHeight));
        const width = Math.max(1, Math.round(naturalWidth * scale));
        const height = Math.max(1, Math.round(naturalHeight * scale));
        // Normalize coordinates near A4 width (~595pt) so layout column thresholds stay consistent with scanned PDFs.
        const logicalScale = width / Math.max(595, Math.min(1200, width * (595 / Math.max(595, width))));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Unable to prepare image canvas for OCR.');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        context.drawImage(img, 0, 0, width, height);
        return { canvas, logicalWidth: width / logicalScale, scale: logicalScale };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

export async function readImageStatement(
    file: File,
    bankName: string,
    bankCurrency: CurrencyCode = DEFAULT_CURRENCY,
    savedMappings: SavedBankMapping[] = [],
    signal: AbortSignal = new AbortController().signal,
    onProgress: (progress: StatementReadProgress) => void = () => {},
    ocrLanguage: OcrLanguage = DEFAULT_OCR_LANGUAGE,
): Promise<ImageReadResult> {
    if (file.size === 0) throw new Error('This image file is empty.');
    if (file.size > MAX_IMAGE_BYTES) throw new Error('Choose a statement image under 10 MiB.');

    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    if (!hasSupportedImageSignature(bytes)) {
        throw new Error('Choose a valid PNG, JPEG, or WebP statement image.');
    }

    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const statementHash = [...digest].map(value => value.toString(16).padStart(2, '0')).join('');

    onProgress({ page: 1, total: 1, phase: 'ocr', fraction: 0 });
    const blob = new Blob([bytes], { type: file.type || 'image/png' });
    const { canvas, logicalWidth, scale } = await decodeToCanvas(blob, signal);

    const ocr = createStatementOcr(ocrLanguage);
    try {
        const cells = await ocr.recognizeCanvas(canvas, scale, 220, signal, fraction => {
            onProgress({ page: 1, total: 1, phase: 'ocr', fraction });
        });
        const details = statementMetadata(groupLines(cells).map(lineText));
        if (details.metadata.detectedCurrency && details.metadata.detectedCurrency !== bankCurrency) {
            return {
                statementHash,
                pages: [{ page: 1, rotation: 0, status: 'needs-review', source: 'ocr' }],
                error: currencyMismatchMessage(details.metadata.detectedCurrency, bankCurrency),
                redact: details.redact,
            };
        }

        const pages: StatementPage[] = [{ page: 1, rotation: 0, status: cells.length ? 'read' : 'needs-review', source: 'ocr' }];
        try {
            const analysis = prepareStatement([cells], [logicalWidth], bankCurrency);
            let statement = analysis.statement;
            let problem = automaticImportProblem({ pages }, statement, bankName);
            if (problem && analysis.draft && savedMappings.length) {
                const matched = matchSavedMappings(analysis.draft, savedMappings, bankCurrency);
                if (matched.status === 'matched' && !automaticImportProblem({ pages }, matched.statement, bankName)) {
                    statement = matched.statement;
                    problem = undefined;
                }
            }
            return {
                statementHash,
                pages,
                draft: analysis.draft,
                statement: problem ? undefined : statement,
                error: problem,
                redact: details.redact,
            };
        } catch (error) {
            if (error instanceof StatementTableError) {
                return { statementHash, pages, error: error.message, redact: details.redact };
            }
            if (error instanceof Error && (error.message.startsWith('Only INR') || error.message.startsWith('This statement uses'))) {
                return { statementHash, pages, error: error.message, redact: details.redact };
            }
            throw error;
        }
    } finally {
        ocr.dispose();
        canvas.width = canvas.height = 0;
    }
}
