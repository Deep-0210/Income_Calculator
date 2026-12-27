import { beforeEach, describe, expect, test, vi } from 'vitest';

const createStatementOcrSpy = vi.fn();

vi.mock('../../src/Service/StatementOcr', () => ({
    createStatementOcr: (...args: unknown[]) => {
        createStatementOcrSpy(...args);
        return {
            dispose: () => {},
            recognize: async () => [],
            recognizeCanvas: async () => [
            { text: 'Currency: INR', page: 1, y: 740, x: 40, width: 65, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: 'Date', page: 1, y: 700, x: 40, width: 22, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: 'Description', page: 1, y: 700, x: 140, width: 52, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: 'Debit', page: 1, y: 700, x: 340, width: 24, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: 'Credit', page: 1, y: 700, x: 420, width: 28, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: 'Balance', page: 1, y: 700, x: 500, width: 36, height: 10, source: 'ocr' as const, confidence: 96 },
            { text: '2026-06-15', page: 1, y: 675, x: 40, width: 48, height: 10, source: 'ocr' as const, confidence: 94 },
            { text: 'Salary Deposit', page: 1, y: 675, x: 140, width: 66, height: 10, source: 'ocr' as const, confidence: 94 },
            { text: '2,500.00', page: 1, y: 675, x: 420, width: 40, height: 10, source: 'ocr' as const, confidence: 94 },
            { text: '3,500.00', page: 1, y: 675, x: 500, width: 40, height: 10, source: 'ocr' as const, confidence: 94 },
        ],
        };
    },
}));

import { readImageStatement } from '../../src/Service/ImageStatement';

function imageFile(bytes: Uint8Array, name = 'scan.png', type = 'image/png') {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const file = new File([buffer], name, { type });
    if (typeof file.arrayBuffer !== 'function') {
        Object.defineProperty(file, 'arrayBuffer', {
            value: async () => buffer,
        });
    }
    return file;
}

describe('ImageStatement PNG/JPEG/WebP OCR parser', () => {
    beforeEach(() => {
        createStatementOcrSpy.mockClear();
    });

    test('rejects invalid image signatures fail-closed', async () => {
        const fakePng = imageFile(new TextEncoder().encode('not-actually-an-image'));
        await expect(readImageStatement(fakePng, 'Fixture Bank', 'INR')).rejects.toThrow(/valid PNG, JPEG, or WebP/);
    });

    test('parses valid PNG screenshot via local OCR into normalized statement rows', async () => {
        const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
        const origCreateObjectURL = URL.createObjectURL;
        const origRevokeObjectURL = URL.revokeObjectURL;
        const origImage = globalThis.Image;
        const origCreateElement = document.createElement.bind(document);

        URL.createObjectURL = () => 'blob:mock-image';
        URL.revokeObjectURL = () => {};
        globalThis.Image = class MockImage {
            naturalWidth = 1200;
            naturalHeight = 800;
            onload: (() => void) | null = null;
            set src(_value: string) {
                queueMicrotask(() => this.onload?.());
            }
        } as unknown as typeof Image;
        vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
            if (tagName === 'canvas') {
                return {
                    width: 1200,
                    height: 800,
                    getContext: () => ({ fillStyle: '#fff', fillRect: () => {}, drawImage: () => {} }),
                } as unknown as HTMLCanvasElement;
            }
            return origCreateElement(tagName);
        });

        try {
            const result = await readImageStatement(imageFile(pngHeader), 'HDFC', 'INR');
            expect(createStatementOcrSpy).toHaveBeenCalledWith('eng');
            expect(result.error).toBeUndefined();
            expect(result.pages).toEqual([{ page: 1, rotation: 0, status: 'read', source: 'ocr' }]);
            expect(result.statement?.rows).toEqual([
                { sourceRowId: 'p1-r3', amountDate: '2026-06-15', description: 'Salary Deposit', amount: 2500, amountType: 'Credit' },
            ]);
            expect(result.statementHash).toMatch(/^[0-9a-f]{64}$/);

            await readImageStatement(imageFile(pngHeader), 'HDFC', 'INR', [], new AbortController().signal, () => {}, 'deu');
            expect(createStatementOcrSpy).toHaveBeenLastCalledWith('deu');
        } finally {
            URL.createObjectURL = origCreateObjectURL;
            URL.revokeObjectURL = origRevokeObjectURL;
            globalThis.Image = origImage;
            vi.restoreAllMocks();
        }
    });
});
