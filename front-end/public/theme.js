// Apply the saved appearance before the first paint. Dark mode is the default.
(() => {
    let theme = 'dark';
    try {
        if (localStorage.getItem('income-calculator-theme') === 'light') theme = 'light';
    } catch { /* Storage may be unavailable. */ }
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111d24' : '#f8faf9');
})();
