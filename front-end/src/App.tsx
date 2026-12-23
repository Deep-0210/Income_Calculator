import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import './App.css';
import LogIn from './Components/LogIn';
import SignUp from './Components/SignUp';
import CheckOtp from './Components/CheckOtp';
import UserMainPage from './Components/AddAmount';
import { PendingRegistration, UserProfile } from './Components/Types/Type';
import { apiRequest } from './Service/Service';
import { ThemeContext, useThemePreference } from './Theme';

const registrationStorageKey = 'income-calculator-pending-registration';

function readRegistration(): PendingRegistration | null {
    try {
        const raw = window.sessionStorage.getItem(registrationStorageKey);
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (typeof value.email === 'string' && typeof value.registrationToken === 'string' && /^[a-f0-9]{64}$/i.test(value.registrationToken)
            && typeof value.requestedAt === 'number' && Date.now() - value.requestedAt < 10 * 60_000) return value;
        window.sessionStorage.removeItem(registrationStorageKey);
    } catch { /* Session storage may be unavailable. */ }
    return null;
}

export default function App() {
    const themePreference = useThemePreference();
    const [registration, setRegistration] = useState<PendingRegistration | null>(readRegistration);
    const [user, setUser] = useState<UserProfile | null | undefined>(undefined);

    useEffect(() => {
        // Remove credentials persisted by older versions of the application.
        try { window.localStorage.removeItem('token'); } catch { /* Storage may be disabled. */ }
        const controller = new AbortController();
        const expireSession = () => setUser(null);
        window.addEventListener('session-expired', expireSession);
        apiRequest<UserProfile>('auth/session', { signal: controller.signal, authenticated: false })
            .then(profile => { if (!controller.signal.aborted) { updateRegistration(null); setUser(profile); } })
            .catch(() => { if (!controller.signal.aborted) setUser(null); });
        return () => {
            controller.abort();
            window.removeEventListener('session-expired', expireSession);
        };
    }, []);

    function updateRegistration(pending: PendingRegistration | null) {
        setRegistration(pending);
        try {
            if (pending) window.sessionStorage.setItem(registrationStorageKey, JSON.stringify(pending));
            else window.sessionStorage.removeItem(registrationStorageKey);
        } catch { /* Session storage may be unavailable. */ }
    }

    function onAuthenticated(profile: UserProfile) {
        updateRegistration(null);
        setUser(profile);
    }

    if (user === undefined) return <p role="status" className="p-5">Checking your session...</p>;

    return (
        <ThemeContext.Provider value={themePreference}>
            <BrowserRouter>
                <Routes>
                    <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <LogIn onAuthenticated={onAuthenticated} />} />
                    <Route path="/sign-up" element={user ? <Navigate to="/dashboard" replace /> : registration ? <Navigate to="/verify-email" replace /> : <SignUp onRegistration={updateRegistration} />} />
                    <Route path="/verify-email" element={user ? <Navigate to="/dashboard" replace /> : <CheckOtp registration={registration} onRegistration={updateRegistration} onAuthenticated={onAuthenticated} onCancel={() => updateRegistration(null)} />} />
                    <Route path="/dashboard" element={user ? <UserMainPage profile={user} onProfileChange={profile => setUser(current => current?.email === user.email ? profile : current)} onLogout={() => setUser(null)} /> : <Navigate to="/" replace />} />
                    <Route path="/userPage" element={<Navigate to="/dashboard" replace />} />
                    <Route path="/check-otp" element={<Navigate to="/verify-email" replace />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                <ToastContainer position="bottom-left" autoClose={3000} theme={themePreference.theme} />
            </BrowserRouter>
        </ThemeContext.Provider>
    );
}
