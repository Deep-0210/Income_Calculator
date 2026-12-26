import { createWorker, OEM, PSM } from 'tesseract.js';

let engine: ReturnType<typeof createWorker> | undefined;

self.onmessage = async ({ data }: MessageEvent<{
    image: Blob;
    workerPath: string;
    corePath: string;
    modelPath: string;
    dpi: number;
}>) => {
    try {
        engine ??= createWorker('eng', OEM.LSTM_ONLY, {
            workerPath: data.workerPath,
            corePath: data.corePath,
            langPath: new URL('.', data.modelPath).href,
            workerBlobURL: false,
            cacheMethod: 'none',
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
        self.postMessage({ failed: true });
    }
};
