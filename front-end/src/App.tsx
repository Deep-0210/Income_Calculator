import { createContext, lazy, ReactNode, Suspense, useCallback, useContext, useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import './App.css';
import LogIn from './Components/LogIn';
import SignUp from './Components/SignUp';
import CheckOtp from './Components/CheckOtp';
import ForgotPassword from './Components/ForgotPassword';
import UserMainPage from './Components/AddAmount';
import { PendingRegistration, UserProfile } from './Components/Types/Type';
import { apiRequest } from './Service/Service';
import { saveActiveImport } from './Service/StatementImport';
import { ThemeContext, useThemePreference } from './Theme';
import { readSessionJson, writeSessionJson } from './Utils/browser';

const REGISTRATION_STORAGE_KEY = 'income-calculator-pending-registration';
const REGISTRATION_LIFETIME_MS = 10 * 60_000;

const StatementImport = lazy(() => import('./Components/StatementImport'));
const ScreenContext = createContext<ReactNode>(null);

function AppScreens() {
    return useContext(ScreenContext);
}

function PageLoader() {
    return (
        <div className="app-loading" role="status" aria-label="Loading">
            <span className="app-loading-spinner" aria-hidden="true" />
        </div>
    );
}

function isValidPendingRegistration(value: unknown): value is PendingRegistration {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Partial<PendingRegistration>;
    return (
        typeof candidate.email === 'string'
        && typeof candidate.registrationToken === 'string'
        && /^[a-f0-9]{64}$/i.test(candidate.registrationToken)
        && typeof candidate.requestedAt === 'number'
        && Date.now() - candidate.requestedAt < REGISTRATION_LIFETIME_MS
    );
}

/** Checks the server session only when entering a protected route. */
function ProtectedRoute({
    user,
    onAuthenticated,
    onUnauthenticated,
    children,
}: {
    user: UserProfile | null | undefined;
    onAuthenticated: (profile: UserProfile) => void;
    onUnauthenticated: () => void;
    children: ReactNode;
}) {
    useEffect(() => {
        if (user !== undefined) return;
        const controller = new AbortController();

        apiRequest<UserProfile>('auth/session', { signal: controller.signal, authenticated: false })
            .then(profile => {
                if (!controller.signal.aborted) onAuthenticated(profile);
            })
            .catch(() => {
                if (!controller.signal.aborted) onUnauthenticated();
            });

        return () => controller.abort();
    }, [user, onAuthenticated, onUnauthenticated]);

    if (user === undefined) return <PageLoader />;
    if (user === null) return <Navigate to="/" replace />;
    return <>{children}</>;
}

export default function App() {
    const themePreference = useThemePreference();
    const [registration, setRegistration] = useState<PendingRegistration | null>(() => (
        readSessionJson(REGISTRATION_STORAGE_KEY, isValidPendingRegistration)
    ));
    // `undefined` = not yet checked; `null` = signed out.
    const [user, setUser] = useState<UserProfile | null | undefined>(undefined);
    const [router, setRouter] = useState<ReturnType<typeof createBrowserRouter>>();

    useEffect(() => {
        const browserRouter = createBrowserRouter([{ path: '*', element: <AppScreens /> }]);
        setRouter(browserRouter);
        return () => browserRouter.dispose();
    }, []);

    useEffect(() => {
        // Remove credentials persisted by older versions of the application.
        try {
            window.localStorage.removeItem('token');
        } catch {
            // Storage may be disabled.
        }

        const expireSession = () => {
            saveActiveImport(null);
            setUser(null);
        };
        window.addEventListener('session-expired', expireSession);
        return () => window.removeEventListener('session-expired', expireSession);
    }, []);

    const updateRegistration = useCallback((pending: PendingRegistration | null) => {
        setRegistration(pending);
        writeSessionJson(REGISTRATION_STORAGE_KEY, pending);
    }, []);

    const onAuthenticated = useCallback((profile: UserProfile) => {
        updateRegistration(null);
        setUser(profile);
    }, [updateRegistration]);

    const onLogout = useCallback(() => {
        saveActiveImport(null);
        setUser(null);
    }, []);

    function handleProfileChange(updated: UserProfile) {
        setUser(current => (current?.email === user?.email ? updated : current));
    }

    if (!router) return null;

    const screens = (
        <>
            <Routes>
                <Route
                    path="/"
                    element={user ? <Navigate to="/dashboard" replace /> : <LogIn onAuthenticated={onAuthenticated} />}
                />
                <Route
                    path="/sign-up"
                    element={
                        user ? <Navigate to="/dashboard" replace />
                            : registration ? <Navigate to="/verify-email" replace />
                                : <SignUp onRegistration={updateRegistration} />
                    }
                />
                <Route
                    path="/verify-email"
                    element={
                        user ? <Navigate to="/dashboard" replace /> : (
                            <CheckOtp
                                registration={registration}
                                onRegistration={updateRegistration}
                                onAuthenticated={onAuthenticated}
                                onCancel={() => updateRegistration(null)}
                            />
                        )
                    }
                />
                <Route path="/forgot-password" element={<ForgotPassword onReset={onLogout} />} />
                <Route
                    path="/dashboard"
                    element={
                        <ProtectedRoute user={user} onAuthenticated={onAuthenticated} onUnauthenticated={onLogout}>
                            {user && (
                                <UserMainPage
                                    profile={user}
                                    onProfileChange={handleProfileChange}
                                    onLogout={onLogout}
                                />
                            )}
                        </ProtectedRoute>
                    }
                />
                <Route
                    path="/dashboard/import"
                    element={
                        <ProtectedRoute user={user} onAuthenticated={onAuthenticated} onUnauthenticated={onLogout}>
                            {user && (
                                <Suspense fallback={<PageLoader />}>
                                    <StatementImport
                                        profile={user}
                                        onProfileChange={handleProfileChange}
                                        onLogout={onLogout}
                                    />
                                </Suspense>
                            )}
                        </ProtectedRoute>
                    }
                />
                <Route path="/userPage" element={<Navigate to="/dashboard" replace />} />
                <Route path="/check-otp" element={<Navigate to="/verify-email" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <ToastContainer className="app-toast-container" position="bottom-left" autoClose={3000} theme={themePreference.theme} />
        </>
    );

    return (
        <ThemeContext.Provider value={themePreference}>
            <ScreenContext.Provider value={screens}>
                <RouterProvider router={router} />
            </ScreenContext.Provider>
        </ThemeContext.Provider>
    );
}
