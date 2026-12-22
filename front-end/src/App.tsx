import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import './App.css';
import LogIn from './Components/LogIn';
import SignUp from './Components/SignUp';
import CheckOtp from './Components/CheckOtp';
import UserMainPage from './Components/AddAmount';
import { PendingRegistration } from './Components/Types/Type';
import { apiRequest } from './Service/Service';

export default function App() {
    const [registration, setRegistration] = useState<PendingRegistration | null>(null);
    const [authenticated, setAuthenticated] = useState<boolean | null>(null);

    useEffect(() => {
        // Remove credentials persisted by older versions of the application.
        try { window.localStorage.removeItem('token'); } catch { /* Storage may be disabled. */ }
        const controller = new AbortController();
        const expireSession = () => setAuthenticated(false);
        window.addEventListener('session-expired', expireSession);
        apiRequest<{ email: string }>('session', { signal: controller.signal, authenticated: false })
            .then(() => { if (!controller.signal.aborted) setAuthenticated(true); })
            .catch(() => { if (!controller.signal.aborted) setAuthenticated(false); });
        return () => {
            controller.abort();
            window.removeEventListener('session-expired', expireSession);
        };
    }, []);

    function onAuthenticated() {
        setRegistration(null);
        setAuthenticated(true);
    }

    if (authenticated === null) return <p role="status" className="p-5 text-white">Checking your session...</p>;

    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={authenticated ? <Navigate to="/userPage" replace /> : <LogIn onAuthenticated={onAuthenticated} />} />
                <Route path="/sign-up" element={authenticated ? <Navigate to="/userPage" replace /> : <SignUp onRegistration={setRegistration} />} />
                <Route path="/check-otp" element={authenticated ? <Navigate to="/userPage" replace /> : <CheckOtp registration={registration} onAuthenticated={onAuthenticated} onCancel={() => setRegistration(null)} />} />
                <Route path="/userPage" element={authenticated ? <UserMainPage onLogout={() => setAuthenticated(false)} /> : <Navigate to="/" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <ToastContainer position="bottom-left" autoClose={3000} />
        </BrowserRouter>
    );
}
