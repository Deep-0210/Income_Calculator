import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import modelPath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import type { PDFPageProxy } from 'pdfjs-dist';
import { DEFAULT_OCR_LANGUAGE, type OcrLanguage, type PositionedText } from '../Components/Types/StatementImport';
import { display } from './StatementParsers/StatementText';
import { originalPagePosition, renderStatementPage } from './StatementPageGeometry';

type ScanWord = {
    text: string;
    confidence: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
};

type PositionMapper = (cx: number, cy: number) => { x: number; y: number };

function groupWordsToCells(
    words: ScanWord[],
    pageNumber: number,
    scale: number,
    viewportHeight: number,
    mapPosition: PositionMapper,
): PositionedText[] {
    const rows: { y: number; height: number; words: ScanWord[] }[] = [];
    for (const word of words.filter(word => display(word.text)).sort((a, b) => a.bbox.y1 - b.bbox.y1)) {
        const height = word.bbox.y1 - word.bbox.y0;
        const row = rows.at(-1);
        if (row && Math.abs(row.y - word.bbox.y1) <= Math.max(3 * scale, Math.min(height, row.height) / 2)) {
            row.words.push(word);
        } else {
            rows.push({ y: word.bbox.y1, height, words: [word] });
        }
    }

    const cells: PositionedText[] = [];
    for (const row of rows) {
        let cell: PositionedText | undefined;
        for (const word of row.words.sort((a, b) => a.bbox.x0 - b.bbox.x0)) {
            const { x0, x1, y0, y1 } = word.bbox;
            const x = x0 / scale;
            const height = (y1 - y0) / scale;
            const end = x1 / scale;
            if (cell && x - cell.x - cell.width <= Math.max(6, Math.min(cell.height, height) * 0.8)) {
                cell.text += ` ${display(word.text)}`;
                cell.width = Math.max(cell.x + cell.width, end) - cell.x;
                cell.confidence = Math.min(cell.confidence!, word.confidence);
                continue;
            }
            const position = mapPosition((x0 + x1) / 2, (y0 + y1) / 2);
            cell = {
                text: display(word.text), page: pageNumber, source: 'ocr', confidence: word.confidence,
                x, y: (viewportHeight - row.y) / scale, width: end - x, height,
                position,
                locator: `p${pageNumber}-o${position.y}-${position.x}`,
            };
            cells.push(cell);
        }
    }
    return cells;
}

function wordCells(words: ScanWord[], page: PDFPageProxy, viewport: ReturnType<PDFPageProxy['getViewport']>): PositionedText[] {
    return groupWordsToCells(words, page.pageNumber, viewport.scale, viewport.height, (cx, cy) => {
        // The anchor is measured in the original PDF coordinate system, even after rotating the view.
        const [pdfX, pdfY] = viewport.convertToPdfPoint(cx, cy);
        return originalPagePosition(page, pdfX, pdfY);
    });
}

export function createStatementOcr(language: OcrLanguage = DEFAULT_OCR_LANGUAGE) {
    let worker: Worker | undefined;
    const dispose = () => {
        worker?.terminate();
        worker = undefined;
    };

    async function enhanceCanvasForOcr(canvas: HTMLCanvasElement) {
        const context = canvas.getContext?.('2d', { willReadFrequently: true });
        if (!context || typeof context.getImageData !== 'function' || !canvas.width || !canvas.height) return;
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const data = frame.data;
        const histogram = new Uint32Array(256);
        for (let i = 0; i < data.length; i += 4) {
            const lum = Math.min(255, Math.max(0, Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])));
            histogram[lum]++;
        }
        const pixels = canvas.width * canvas.height;
        const lowCut = Math.floor(pixels * 0.01);
        const highCut = Math.floor(pixels * 0.99);
        let cumulative = 0;
        let lo = 0;
        let hi = 255;
        for (let l = 0; l < 256; l++) {
            cumulative += histogram[l];
            if (cumulative <= lowCut) lo = l;
            if (cumulative >= highCut) {
                hi = l;
                break;
            }
        }
        const span = Math.max(32, hi - lo);
        const stretch = lo > 18 || hi < 238;
        for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            const norm = stretch ? Math.max(0, Math.min(255, ((lum - lo) * 255) / span)) : lum;
            const adjusted = Math.round(norm > 185 ? Math.min(255, norm * 1.06) : norm < 95 ? Math.max(0, norm * 0.88) : norm);
            data[i] = data[i + 1] = data[i + 2] = adjusted;
        }
        context.putImageData(frame, 0, 0);
    }

    async function runCanvasOcr(canvas: HTMLCanvasElement, dpi: number, signal: AbortSignal, onProgress: (value: number) => void) {
        await enhanceCanvasForOcr(canvas);
        const image = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Unable to encode page')), 'image/png');
        });
        signal.throwIfAborted();
        worker ??= new Worker(new URL('./StatementOcrWorker.ts', import.meta.url), { type: 'module' });
        const active = worker;
        return new Promise<ScanWord[]>((resolve, reject) => {
            const cancel = () => {
                dispose();
                reject(signal.reason);
            };
            const failed = () => {
                dispose();
                signal.removeEventListener('abort', cancel);
                reject(new Error('Unable to recognize this page'));
            };
            signal.addEventListener('abort', cancel, { once: true });
            active.onerror = event => {
                event.preventDefault();
                failed();
            };
            active.onmessageerror = failed;
            active.onmessage = ({ data }: MessageEvent<{ progress?: number; failed?: boolean; words?: ScanWord[] }>) => {
                if (data.progress !== undefined) {
                    onProgress(data.progress);
                } else if (data.words) {
                    signal.removeEventListener('abort', cancel);
                    active.onmessage = null;
                    resolve(data.words);
                } else if (data.failed) {
                    failed();
                }
            };
            const absolute = (path: string) => new URL(path, window.location.origin).href;
            active.postMessage({ image, dpi, language, workerPath: absolute(workerPath), corePath: absolute(corePath), modelPath: absolute(modelPath) });
        });
    }

    return {
        dispose,
        async recognize(page: PDFPageProxy, rotation: number, dpi: number, signal: AbortSignal, onProgress: (value: number) => void) {
            const canvas = document.createElement('canvas');
            try {
                const viewport = await renderStatementPage(page, canvas, rotation, dpi / 72, signal);
                const words = await runCanvasOcr(canvas, dpi, signal, onProgress);
                return wordCells(words, page, viewport);
            } finally {
                canvas.width = canvas.height = 0;
            }
        },
        async recognizeCanvas(canvas: HTMLCanvasElement, scale: number, dpi: number, signal: AbortSignal, onProgress: (value: number) => void) {
            const words = await runCanvasOcr(canvas, dpi, signal, onProgress);
            const width = Math.max(1, canvas.width);
            const height = Math.max(1, canvas.height);
            return groupWordsToCells(words, 1, scale, height, (cx, cy) => ({
                x: Math.max(0, Math.min(10_000, Math.round((cx / width) * 10_000))),
                y: Math.max(0, Math.min(10_000, Math.round((cy / height) * 10_000))),
            }));
        },
    };
}
