import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { LuMoon, LuSun } from 'react-icons/lu';

type Theme = 'light' | 'dark';

const themeStorageKey = 'income-calculator-theme';

function storedTheme(): Theme {
    try {
        return window.localStorage.getItem(themeStorageKey) === 'light' ? 'light' : 'dark';
    } catch {
        return 'dark';
    }
}

export function useThemePreference() {
    const [theme, setTheme] = useState<Theme>(storedTheme);

    useEffect(() => {
        const onStorageChange = (event: StorageEvent) => {
            if (event.key === themeStorageKey || event.key === null) setTheme(storedTheme());
        };
        window.addEventListener('storage', onStorageChange);
        return () => window.removeEventListener('storage', onStorageChange);
    }, []);

    useLayoutEffect(() => {
        document.documentElement.dataset.theme = theme;
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111d24' : '#f8faf9');
    }, [theme]);

    function toggleTheme() {
        const next = theme === 'dark' ? 'light' : 'dark';
        setTheme(next);
        try {
            window.localStorage.setItem(themeStorageKey, next);
        } catch { /* Theme switching still works when storage is unavailable. */ }
    }

    return { theme, toggleTheme };
}

export const ThemeContext = createContext<ReturnType<typeof useThemePreference> | null>(null);

export default function ThemeToggle() {
    const context = useContext(ThemeContext);
    if (!context) throw new Error('ThemeToggle requires ThemeContext');
    const { theme, toggleTheme } = context;
    const isDark = theme === 'dark';
    const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';

    return (
        <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={label} title={label}>
            {isDark ? <LuSun aria-hidden="true" /> : <LuMoon aria-hidden="true" />}
            <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
        </button>
    );
}
