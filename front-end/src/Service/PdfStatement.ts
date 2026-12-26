import { getDocument, GlobalWorkerOptions, PasswordException, PasswordResponses } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PositionedText } from '../Components/Types/StatementImport';
import { prepareStatement } from './StatementParsers';

GlobalWorkerOptions.workerSrc = workerUrl;

export const maxPdfBytes = 10 * 1024 * 1024;
const maximumPages = 100;
const maximumTextItems = 150_000;
const timeoutMs = 60_000;

export class StatementPasswordError extends Error {
    constructor(readonly incorrect: boolean) {
        super(incorrect ? 'Incorrect PDF password. Please try again.' : 'This statement is password-protected. Enter its PDF password.');
    }
}

export async function readPdfStatement(
    file: File, password: string, signal: AbortSignal, onProgress: (page: number, total: number) => void,
) {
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
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: (() => void) | undefined;
    const interrupted = new Promise<never>((_resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => reject(new Error('Reading this statement took too long. Try a smaller PDF.')), timeoutMs);
    });
    async function extract() {
        const document = await task.promise;
        if (document.numPages > maximumPages) throw new Error('Choose a statement with at most 100 pages.');
        const pages: PositionedText[][] = [];
        let textItems = 0;
        for (let number = 1; number <= document.numPages; number++) {
            signal.throwIfAborted();
            onProgress(number, document.numPages);
            const page = await document.getPage(number);
            const reader = page.streamTextContent().getReader();
            const positioned: PositionedText[] = [];
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    for (const item of value.items) {
                        if (!('str' in item) || !item.str.trim()) continue;
                        if (++textItems > maximumTextItems) throw new Error('This PDF contains too much text. Try a smaller statement.');
                        positioned.push({
                            text: item.str, page: number, x: item.transform[4], y: item.transform[5],
                            width: item.width, height: item.height,
                        });
                    }
                }
            } finally {
                void reader.cancel().catch(() => {});
                reader.releaseLock();
                page.cleanup();
            }
            pages.push(positioned);
        }
        return { ...prepareStatement(pages), statementHash };
    }
    try {
        return await Promise.race([interrupted, extract()]);
    } catch (error) {
        if (error instanceof PasswordException) throw new StatementPasswordError(error.code === PasswordResponses.INCORRECT_PASSWORD);
        if (error instanceof Error && ['InvalidPDFException', 'UnknownErrorException', 'FormatError'].includes(error.name)) {
            throw new Error('This PDF could not be read. Download a fresh copy and try again.');
        }
        throw error;
    } finally {
        if (cancel) signal.removeEventListener('abort', cancel);
        clearTimeout(timer);
        await task.destroy().catch(() => {});
    }
}
