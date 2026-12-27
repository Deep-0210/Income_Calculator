import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import modelPath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { PositionedText } from '../Components/Types/StatementImport';
import { display } from './StatementParsers/StatementText';
import { originalPagePosition, renderStatementPage } from './StatementPageGeometry';

type ScanWord = {
    text: string;
    confidence: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
};

function wordCells(words: ScanWord[], page: PDFPageProxy, viewport: ReturnType<PDFPageProxy['getViewport']>): PositionedText[] {
    const rows: { y: number; height: number; words: ScanWord[] }[] = [];
    for (const word of words.filter(word => display(word.text)).sort((a, b) => a.bbox.y1 - b.bbox.y1)) {
        const height = word.bbox.y1 - word.bbox.y0;
        const row = rows.at(-1);
        if (row && Math.abs(row.y - word.bbox.y1) <= Math.max(3 * viewport.scale, Math.min(height, row.height) / 2)) {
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
            const x = x0 / viewport.scale;
            const height = (y1 - y0) / viewport.scale;
            const end = x1 / viewport.scale;
            if (cell && x - cell.x - cell.width <= Math.max(6, Math.min(cell.height, height) * 0.8)) {
                cell.text += ` ${display(word.text)}`;
                cell.width = Math.max(cell.x + cell.width, end) - cell.x;
                cell.confidence = Math.min(cell.confidence!, word.confidence);
                continue;
            }
            // The anchor is measured in the original PDF coordinate system, even after rotating the view.
            const [pdfX, pdfY] = viewport.convertToPdfPoint((x0 + x1) / 2, (y0 + y1) / 2);
            const position = originalPagePosition(page, pdfX, pdfY);
            cell = {
                text: display(word.text), page: page.pageNumber, source: 'ocr', confidence: word.confidence,
                x, y: (viewport.height - row.y) / viewport.scale, width: end - x, height,
                position,
                locator: `p${page.pageNumber}-o${position.y}-${position.x}`,
            };
            cells.push(cell);
        }
    }
    return cells;
}

export function createStatementOcr() {
    let worker: Worker | undefined;
    const dispose = () => {
        worker?.terminate();
        worker = undefined;
    };

    return {
        dispose,
        async recognize(page: PDFPageProxy, rotation: number, dpi: number, signal: AbortSignal, onProgress: (value: number) => void) {
            const canvas = document.createElement('canvas');
            try {
                const viewport = await renderStatementPage(page, canvas, rotation, dpi / 72, signal);
                const image = await new Promise<Blob>((resolve, reject) => {
                    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Unable to encode page')), 'image/png');
                });
                signal.throwIfAborted();
                worker ??= new Worker(new URL('./StatementOcrWorker.ts', import.meta.url), { type: 'module' });
                const active = worker;
                const words = await new Promise<ScanWord[]>((resolve, reject) => {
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
                    active.postMessage({ image, dpi, workerPath: absolute(workerPath), corePath: absolute(corePath), modelPath: absolute(modelPath) });
                });
                return wordCells(words, page, viewport);
            } finally {
                canvas.width = canvas.height = 0;
            }
        },
    };
}
