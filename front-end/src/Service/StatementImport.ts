import {
    ConfirmedRow,
    ImportConfirmation,
    ImportEnvelope,
    ImportHistory,
    ImportResult,
    PreviewRow,
    SavedBankMapping,
    SavedMappingPayload,
    StatementRow,
} from '../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, toMinorUnitString } from '../Utils/currency';
import { readSessionJson, writeSessionJson } from '../Utils/browser';
import { apiRequest } from './Service';

const ENDPOINT = 'transactions/imports';
const ACTIVE_IMPORT_KEY = 'income-calculator-active-import';
const MAX_BODY_BYTES = 3 * 1024 * 1024;
export const maxRows = 1000;

interface ActiveImport {
    requestId: string;
    importId?: string;
}

const UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function validImportId(id: unknown): id is string {
    return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
}

export function saveActiveImport(value: ActiveImport | null) {
    writeSessionJson(ACTIVE_IMPORT_KEY, value);
}

function isActiveImport(candidate: unknown): candidate is ActiveImport {
    if (typeof candidate !== 'object' || candidate === null) return false;
    const item = candidate as Partial<ActiveImport>;
    return typeof item.requestId === 'string' && UUID_PATTERN.test(item.requestId);
}

export function readActiveImport(): ActiveImport | null {
    const value = readSessionJson<ActiveImport>(ACTIVE_IMPORT_KEY, isActiveImport);
    if (!value) return null;
    return {
        requestId: value.requestId,
        importId: validImportId(value.importId) ? value.importId : undefined,
    };
}

function validateBody(body: ImportEnvelope & { rows: ConfirmedRow[] }) {
    if (body.rows.length > maxRows || new TextEncoder().encode(JSON.stringify(body)).length > MAX_BODY_BYTES) {
        throw new Error('This selection is too large. Choose fewer transactions and try again.');
    }
    return body;
}

function importRow(
    { sourceRowId, amountDate, amountType, amount, description, reference }: StatementRow,
    currency: CurrencyCode,
): StatementRow {
    return {
        sourceRowId,
        amountDate,
        amountType,
        amount,
        ...(currency !== DEFAULT_CURRENCY && amount > 0 && { amountMinor: toMinorUnitString(amount, currency) }),
        description,
        reference,
    };
}

export async function previewRows(envelope: ImportEnvelope, rows: StatementRow[], signal?: AbortSignal) {
    const results: PreviewRow[] = [];
    for (let i = 0; i < rows.length; i += maxRows) {
        const response = await apiRequest<{ rows: PreviewRow[] }>(`${ENDPOINT}/preview`, {
            method: 'POST',
            body: validateBody({
                ...envelope,
                rows: rows.slice(i, i + maxRows).map(row => importRow(row, envelope.currency)),
            }),
            signal,
        });
        results.push(...response.rows);
    }
    return results;
}

export function saveImport(body: ImportConfirmation) {
    const rows = body.rows.map(row => ({
        ...importRow(row, body.currency),
        allowPossibleDuplicate: row.allowPossibleDuplicate,
        acknowledgedMatchHash: row.acknowledgedMatchHash,
    }));
    return apiRequest<ImportResult>(ENDPOINT, { method: 'POST', body: validateBody({ ...body, rows }) });
}

export function listImports(page: number, signal?: AbortSignal, requestId?: string) {
    const query = new URLSearchParams({ page: String(page), limit: '20' });
    if (requestId) query.set('requestId', requestId);
    return apiRequest<ImportHistory>(`${ENDPOINT}?${query}`, { signal });
}

export function getImport(id: string, signal?: AbortSignal) {
    return apiRequest<ImportResult>(`${ENDPOINT}/${encodeURIComponent(id)}`, { signal });
}

export function retryImport(id: string) {
    return apiRequest<ImportResult>(`${ENDPOINT}/${encodeURIComponent(id)}/retry`, { method: 'POST', body: {} });
}

export function listBankMappings(bankId: string, signal?: AbortSignal) {
    return apiRequest<SavedBankMapping[]>(`banks/${encodeURIComponent(bankId)}/mappings`, { signal });
}

export function saveBankMapping(bankId: string, payload: SavedMappingPayload) {
    return apiRequest<SavedBankMapping>(`banks/${encodeURIComponent(bankId)}/mappings`, {
        method: 'POST',
        body: payload,
    });
}

export function replaceBankMapping(bankId: string, mappingId: string, payload: SavedMappingPayload) {
    return apiRequest<SavedBankMapping>(`banks/${encodeURIComponent(bankId)}/mappings/${encodeURIComponent(mappingId)}`, {
        method: 'PUT',
        body: payload,
    });
}

export function deleteBankMapping(bankId: string, mappingId: string) {
    return apiRequest<{ Message: string }>(`banks/${encodeURIComponent(bankId)}/mappings/${encodeURIComponent(mappingId)}`, {
        method: 'DELETE',
    });
}
