import { useEffect, useRef, useState } from 'react';
import type { StatementPdfSession } from '../../Service/PdfStatement';
import type { PagePosition } from '../Types/StatementImport';

export default function useSourcePage(pdf: StatementPdfSession, page: number) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const toOriginal = useRef<(position: PagePosition) => PagePosition>();
    const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
    useEffect(() => {
        const controller = new AbortController();
        const target = canvas.current;
        if (!target) return;
        void pdf.render(page, target, controller.signal)
            .then(convert => {
                if (!controller.signal.aborted) {
                    toOriginal.current = convert;
                    setStatus('ready');
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setStatus('failed');
            });
        return () => {
            controller.abort();
            target.width = target.height = 0;
        };
    }, [pdf, page]);
    return { canvas, status, toOriginal };
}
