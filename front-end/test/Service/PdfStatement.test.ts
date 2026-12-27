// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { readPdfStatement } from '../../src/Service/PdfStatement';

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: {}, OPS: {}, PasswordException: class extends Error {} }));

test.each(['request', 'session', 'timeout'] as const)('interrupts a pending page fetch when retry ends through %s', async cause => {
    const cleanup = vi.fn();
    const page = {
        rotate: 0,
        view: [0, 0, 600, 800],
        getViewport: () => ({ width: 600, height: 800, convertToViewportPoint: (x: number, y: number) => [x, 800 - y] }),
        getOperatorList: async () => ({ fnArray: [] }),
        streamTextContent: () => new ReadableStream({ start(controller) {
            controller.enqueue({ items: [
                { str: 'Statement', width: 50, height: 10, transform: [10, 0, 0, 10, 25, 700] },
            ] });
            controller.close();
        } }),
        cleanup,
    };
    let rejectFetch!: (error: Error) => void;
    const pendingPage = new Promise<never>((_resolve, reject) => { rejectFetch = reject; });
    const getPage = vi.fn().mockResolvedValueOnce(page).mockReturnValueOnce(pendingPage);
    const destroy = vi.fn(async () => {});
    getDocument.mockReturnValueOnce({ promise: Promise.resolve({ numPages: 1, getPage }), destroy });

    const file = new File(['%PDF-1.7'], 'fixture.pdf', { type: 'application/pdf' });
    const { session } = await readPdfStatement(file, '', new AbortController().signal, vi.fn());
    expect(session).toBeDefined();
    const request = new AbortController();
    const timeout = new AbortController();
    const timeoutSpy = cause === 'timeout' ? vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal) : undefined;
    try {
        const retry = session!.retry(1, false, request.signal, vi.fn());
        const rejection = expect(retry).rejects.toMatchObject({ name: cause === 'timeout' ? 'TimeoutError' : 'AbortError' });
        if (cause === 'request') request.abort();
        if (cause === 'session') await session!.close();
        if (cause === 'timeout') timeout.abort(new DOMException('Page fetch timed out', 'TimeoutError'));
        await rejection;
        rejectFetch(new Error('Late PDF transport failure'));
        expect(getPage).toHaveBeenCalledTimes(2);
        expect(cleanup).toHaveBeenCalledTimes(1);
        if (cause === 'timeout') expect(timeoutSpy).toHaveBeenCalledWith(60_000);
    } finally {
        timeoutSpy?.mockRestore();
        await session?.close();
    }
    expect(destroy).toHaveBeenCalledOnce();
});
