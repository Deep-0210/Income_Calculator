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

export default function App() {
    const themePreference = useThemePreference();
    const [registration, setRegistration] = useState<PendingRegistration | null>(null);
    const [user, setUser] = useState<UserProfile | null | undefined>(undefined);

    useEffect(() => {
        // Remove credentials persisted by older versions of the application.
        try { window.localStorage.removeItem('token'); } catch { /* Storage may be disabled. */ }
        const controller = new AbortController();
        const expireSession = () => setUser(null);
        window.addEventListener('session-expired', expireSession);
        apiRequest<UserProfile>('auth/session', { signal: controller.signal, authenticated: false })
            .then(profile => { if (!controller.signal.aborted) setUser(profile); })
            .catch(() => { if (!controller.signal.aborted) setUser(null); });
        return () => {
            controller.abort();
            window.removeEventListener('session-expired', expireSession);
        };
    }, []);

    function onAuthenticated(profile: UserProfile) {
        setRegistration(null);
        setUser(profile);
    }

    if (user === undefined) return <p role="status" className="p-5">Checking your session...</p>;

    return (
        <ThemeContext.Provider value={themePreference}>
            <BrowserRouter>
                <Routes>
                    <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <LogIn onAuthenticated={onAuthenticated} />} />
                    <Route path="/sign-up" element={user ? <Navigate to="/dashboard" replace /> : <SignUp onRegistration={setRegistration} />} />
                    <Route path="/verify-email" element={user ? <Navigate to="/dashboard" replace /> : <CheckOtp registration={registration} onAuthenticated={onAuthenticated} onCancel={() => setRegistration(null)} />} />
                    <Route path="/dashboard" element={user ? <UserMainPage profile={user} onProfileChange={profile => setUser(current => current?.email === profile.email ? profile : current)} onLogout={() => setUser(null)} /> : <Navigate to="/" replace />} />
                    <Route path="/userPage" element={<Navigate to="/dashboard" replace />} />
                    <Route path="/check-otp" element={<Navigate to="/verify-email" replace />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                <ToastContainer position="bottom-left" autoClose={3000} theme={themePreference.theme} />
            </BrowserRouter>
        </ThemeContext.Provider>
    );
}
