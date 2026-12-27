import { createWorker, OEM, PSM } from 'tesseract.js';

let engine: ReturnType<typeof createWorker> | undefined;
let activeLanguage: string | undefined;

self.onmessage = async ({ data }: MessageEvent<{
    image: Blob;
    workerPath: string;
    corePath: string;
    modelPath: string;
    dpi: number;
    language?: string;
}>) => {
    try {
        const requestedLanguage = data.language || 'eng';
        if (engine && activeLanguage !== requestedLanguage) {
            const previous = await engine.catch(() => undefined);
            await previous?.terminate().catch(() => {});
            engine = undefined;
        }
        activeLanguage = requestedLanguage;
        const bundledEnglish = requestedLanguage === 'eng';
        engine ??= createWorker(requestedLanguage, OEM.LSTM_ONLY, {
            workerPath: data.workerPath,
            corePath: data.corePath,
            ...(bundledEnglish ? { langPath: new URL('.', data.modelPath).href, cacheMethod: 'none' } : {}),
            workerBlobURL: false,
            logger: message => {
                if (message.status === 'recognizing text') self.postMessage({ progress: message.progress });
            },
            errorHandler: () => self.postMessage({ failed: true }),
        });
        const worker = await engine;
        await worker.setParameters({
            tessedit_pageseg_mode: PSM.SPARSE_TEXT,
            user_defined_dpi: String(data.dpi),
        });
        const result = await worker.recognize(data.image, {}, { text: false, blocks: true });
        const words = (result.data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => (
            paragraph.lines.flatMap(line => line.words.map(({ text, bbox, confidence }) => ({ text, bbox, confidence })))
        )));
        self.postMessage({ words });
    } catch {
        engine = undefined;
        self.postMessage({ failed: true });
    }
};
