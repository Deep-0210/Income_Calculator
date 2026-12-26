import { ReactNode, useEffect, useId, useRef } from 'react';

export default function StatementImportDialog({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
    const id = useId();
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => { if (element?.open) element.close(); };
    }, []);
    return (
        <dialog ref={dialog} className="dashboard-delete-dialog import-dialog" aria-labelledby={id} aria-modal="true"
            onCancel={event => { event.preventDefault(); onCancel(); }}>
            <h2 id={id}>{title}</h2>
            {children}
        </dialog>
    );
}
