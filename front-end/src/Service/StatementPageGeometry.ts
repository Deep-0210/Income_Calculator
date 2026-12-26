import type { PDFPageProxy } from 'pdfjs-dist';
import type { PagePosition } from '../Components/Types/StatementImport';

const maximumPixels = 8_000_000;
const maximumSide = 4096;

export interface PageBounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export function pageBounds(first: PagePosition, second: PagePosition): PageBounds {
    return {
        left: Math.min(first.x, second.x), right: Math.max(first.x, second.x),
        top: Math.min(first.y, second.y), bottom: Math.max(first.y, second.y),
    };
}

export function containsPagePoint(bounds: PageBounds, { x, y }: PagePosition) {
    return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
}

export async function renderStatementPage(
    page: PDFPageProxy, canvas: HTMLCanvasElement, rotation: number, scale: number, signal: AbortSignal,
) {
    signal.throwIfAborted();
    const size = page.getViewport({ scale: 1, rotation });
    const boundedScale = Math.min(scale, Math.sqrt(maximumPixels / (size.width * size.height)), maximumSide / Math.max(size.width, size.height));
    const viewport = page.getViewport({ scale: boundedScale, rotation });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const task = page.render({ canvas, viewport, background: '#fff' });
    const cancel = () => task.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
        await task.promise;
        signal.throwIfAborted();
        return viewport;
    } finally {
        signal.removeEventListener('abort', cancel);
    }
}

export function originalPagePosition(page: Pick<PDFPageProxy, 'view'>, x: number, y: number): PagePosition {
    const [left, bottom, right, top] = page.view;
    const normalize = (offset: number, span: number) => Math.round(1000 * Math.max(0, Math.min(1, offset / span))) * 10;
    return { x: normalize(x - left, right - left), y: normalize(top - y, top - bottom) };
}

export function displayPosition(position: PagePosition, rotation: number): PagePosition {
    const { x, y } = position;
    switch (rotation) {
        case 90: return { x: 10_000 - y, y: x };
        case 180: return { x: 10_000 - x, y: 10_000 - y };
        case 270: return { x: y, y: 10_000 - x };
        default: return position;
    }
}

export function sourceRowPosition(sourceRowId: string) {
    const found = /^p(\d+)-[mo](\d+)-(\d+)$/.exec(sourceRowId);
    return found ? { x: Number(found[3]), y: Number(found[2]) } : undefined;
}

export function sameSourceLine(first: PagePosition, second: PagePosition, rotation: number) {
    const a = displayPosition(first, rotation);
    const b = displayPosition(second, rotation);
    return Math.abs(a.y - b.y) <= 65 && Math.abs(a.x - b.x) <= 230;
}
