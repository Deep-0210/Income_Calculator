import '@testing-library/jest-dom/vitest';

// JSDOM does not implement the native dialog methods.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { value(this: HTMLDialogElement) { this.open = true; }, configurable: true },
        close: { value(this: HTMLDialogElement) { this.open = false; }, configurable: true },
    });
}
