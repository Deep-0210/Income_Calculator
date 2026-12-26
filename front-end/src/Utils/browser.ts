/** Safely reads and parses a JSON value from `sessionStorage`, returning `null` on failure. */
export function readSessionJson<T>(key: string, isValid?: (value: unknown) => value is T): T | null {
    try {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!isValid || isValid(parsed)) {
            return parsed as T;
        }
        window.sessionStorage.removeItem(key);
    } catch {
        // Session storage may be unavailable in private browsing or restricted contexts.
    }
    return null;
}

/** Safely writes or removes a JSON value in `sessionStorage`. */
export function writeSessionJson(key: string, value: unknown | null): void {
    try {
        if (value === null) {
            window.sessionStorage.removeItem(key);
        } else {
            window.sessionStorage.setItem(key, JSON.stringify(value));
        }
    } catch {
        // Session storage may be unavailable.
    }
}

/** Formats today's local calendar date as `YYYY-MM-DD`. */
export function todayLocalDate(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
}

/** Extracts up to 6 numeric digits from an OTP input string. */
export function sanitizeOtpInput(value: string): string {
    return value.replace(/[^0-9]/g, '').slice(0, 6);
}
