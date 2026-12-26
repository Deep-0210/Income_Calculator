import { ConfirmedRow, ImportConfirmation, ImportEnvelope, ImportHistory, ImportResult, PreviewRow, StatementRow } from '../Components/Types/StatementImport';
import { apiRequest } from './Service';

const endpoint = 'transactions/imports';
const activeKey = 'income-calculator-active-import';
const maxBodyBytes = 3 * 1024 * 1024;
export const maxRows = 1000;

interface ActiveImport { requestId: string; importId?: string }

export function saveActiveImport(value: ActiveImport | null) {
    try {
        if (value) window.sessionStorage.setItem(activeKey, JSON.stringify(value));
        else window.sessionStorage.removeItem(activeKey);
    } catch { /* Session storage may be unavailable. */ }
}

export function readActiveImport(): ActiveImport | null {
    try {
        const value = JSON.parse(window.sessionStorage.getItem(activeKey) ?? 'null');
        if (value && typeof value.requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.requestId)) {
            return { requestId: value.requestId, importId: validImportId(value.importId) ? value.importId : undefined };
        }
    } catch { /* Session storage may be unavailable. */ }
    return null;
}

export function validImportId(id: unknown): id is string {
    return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
}

function validateBody(body: ImportEnvelope & { rows: ConfirmedRow[] }) {
    if (body.rows.length > maxRows || new TextEncoder().encode(JSON.stringify(body)).length > maxBodyBytes) {
        throw new Error('This selection is too large. Choose fewer transactions and try again.');
    }
    return body;
}

export async function previewRows(envelope: ImportEnvelope, rows: StatementRow[], signal?: AbortSignal) {
    const results: PreviewRow[] = [];
    for (let i = 0; i < rows.length; i += maxRows) {
        const response = await apiRequest<{ rows: PreviewRow[] }>(`${endpoint}/preview`, {
            method: 'POST', body: validateBody({ ...envelope, rows: rows.slice(i, i + maxRows) }), signal,
        });
        results.push(...response.rows);
    }
    return results;
}

export function saveImport(body: ImportConfirmation) {
    validateBody(body);
    return apiRequest<ImportResult>(endpoint, { method: 'POST', body });
}

export function listImports(page: number, signal?: AbortSignal, requestId?: string) {
    const query = new URLSearchParams({ page: String(page), limit: '20' });
    if (requestId) query.set('requestId', requestId);
    return apiRequest<ImportHistory>(`${endpoint}?${query}`, { signal });
}

export function getImport(id: string, signal?: AbortSignal) {
    return apiRequest<ImportResult>(`${endpoint}/${encodeURIComponent(id)}`, { signal });
}

export function retryImport(id: string) {
    return apiRequest<ImportResult>(`${endpoint}/${encodeURIComponent(id)}/retry`, { method: 'POST', body: {} });
}
