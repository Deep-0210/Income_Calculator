import '@testing-library/jest-dom/vitest';

// JSDOM does not implement the native dialog methods.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { value(this: HTMLDialogElement) { this.open = true; }, configurable: true },
        close: { value(this: HTMLDialogElement) { this.open = false; }, configurable: true },
    });
}

// Provide an in-memory Storage implementation when Node's --localstorage-file is unset in jsdom tests.
if (typeof window !== 'undefined' && typeof window.localStorage?.clear !== 'function') {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
        get length() { return store.size; },
        clear() { store.clear(); },
        getItem(key: string) { return store.get(key) ?? null; },
        key(index: number) { return Array.from(store.keys())[index] ?? null; },
        removeItem(key: string) { store.delete(key); },
        setItem(key: string, value: string) { store.set(key, String(value)); },
    };
    Object.defineProperty(window, 'localStorage', { value: memoryStorage, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage, configurable: true, writable: true });
}
