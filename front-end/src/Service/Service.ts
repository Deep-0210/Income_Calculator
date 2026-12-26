const configuredApi = import.meta.env.VITE_API_BASE_URL ?? import.meta.env.REACT_APP_API;
const apiBase = (configuredApi || (import.meta.env.DEV ? `${window.location.protocol}//${window.location.hostname}:3010` : '')).replace(/\/+$/, '');

export class ApiError extends Error {
    constructor(message: string, public readonly status: number, public readonly code?: string, public readonly details?: Record<string, unknown>) {
        super(message);
        this.name = 'ApiError';
    }
}

interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: object;
    signal?: AbortSignal;
    authenticated?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body, signal, authenticated = true } = options;
    const response = await fetch(`${apiBase}/api/v1/${path}`, {
        method,
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        if (response.status === 401 && authenticated) {
            window.dispatchEvent(new Event('session-expired'));
        }
        const message = typeof data?.Message === 'string' ? data.Message : 'The request could not be completed.';
        throw new ApiError(message, response.status, typeof data?.code === 'string' ? data.code : undefined, data ?? undefined);
    }
    if (data === null) throw new ApiError('The server returned an invalid response.', response.status);
    return data as T;
}

export function errorMessage(error: unknown): string {
    return error instanceof ApiError ? error.message : 'Unable to connect. Please try again.';
}
