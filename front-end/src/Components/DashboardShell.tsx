import { MouseEvent, ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LuFileUp, LuLayoutDashboard, LuLogOut } from 'react-icons/lu';
import { toast } from 'react-toastify';
import { apiRequest, errorMessage } from '../Service/Service';
import { MessageResponse, UserProfile } from './Types/Type';
import ProfileEditor from './ProfileEditor';
import ThemeToggle from '../Theme';
import './Dashboard.css';

export interface DashboardSessionProps {
    profile: UserProfile;
    onProfileChange: (profile: UserProfile) => void;
    onLogout: () => void;
}

export default function DashboardShell({ profile, onProfileChange, onLogout, confirmNavigation, children }: DashboardSessionProps & {
    confirmNavigation?: (action: () => void) => void;
    children: ReactNode;
}) {
    const location = useLocation();
    const navigate = useNavigate();
    const [loggingOut, setLoggingOut] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);

    const onImportRoute = location.pathname.startsWith('/dashboard/import');

    function handleNavClick(event: MouseEvent<HTMLAnchorElement>, target: string) {
        if (!confirmNavigation || location.pathname === target) return;
        event.preventDefault();
        confirmNavigation(() => navigate(target));
    }

    async function logout() {
        setLoggingOut(true);
        try {
            await apiRequest<MessageResponse>('auth/session', { method: 'DELETE' });
            onLogout();
        } catch (error) {
            toast.error(errorMessage(error));
        } finally {
            setLoggingOut(false);
        }
    }

    const displayName = profile.name?.trim() || '';
    const initials = displayName ? displayName.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase() : profile.email.charAt(0).toUpperCase();

    return (
        <div className="dashboard-page">
            <header className="dashboard-header">
                <div className="dashboard-header-inner">
                    <div className="dashboard-header-left">
                        <Link
                            to="/dashboard"
                            className="dashboard-brand"
                            onClick={event => handleNavClick(event, '/dashboard')}
                        >
                            <img src="/logo192.png" alt="" width={40} height={40} />
                            <span>Income Calculator</span>
                        </Link>
                        <nav className="dashboard-nav" aria-label="Primary">
                            <Link
                                to="/dashboard"
                                className="dashboard-nav-link"
                                aria-current={!onImportRoute ? 'page' : undefined}
                                onClick={event => handleNavClick(event, '/dashboard')}
                            >
                                <LuLayoutDashboard aria-hidden="true" />
                                <span>Overview</span>
                            </Link>
                            <Link
                                to="/dashboard/import"
                                className="dashboard-nav-link"
                                aria-current={onImportRoute ? 'page' : undefined}
                                onClick={event => handleNavClick(event, '/dashboard/import')}
                            >
                                <LuFileUp aria-hidden="true" />
                                <span>Import statement</span>
                            </Link>
                        </nav>
                    </div>
                    <div className="dashboard-header-actions">
                        <button type="button" className="dashboard-profile-button" aria-label="Edit profile" aria-expanded={profileOpen} aria-controls={profileOpen ? 'profile-editor' : undefined} onClick={() => setProfileOpen(open => !open)}>
                            <span className="dashboard-avatar" aria-hidden="true">{initials}</span>
                            <span className="dashboard-profile-identity"><strong>{displayName || 'Add your name'}</strong><span>{profile.email}</span></span>
                        </button>
                        <ThemeToggle />
                        <button type="button" disabled={loggingOut} className="dashboard-sign-out" onClick={() => confirmNavigation ? confirmNavigation(() => { void logout(); }) : void logout()} aria-label={loggingOut ? 'Signing out' : 'Sign out'}>
                            <LuLogOut aria-hidden="true" /> <span>{loggingOut ? 'Signing out...' : 'Sign out'}</span>
                        </button>
                    </div>
                </div>
            </header>
            <main className="dashboard-content">
                {profileOpen && <ProfileEditor profile={profile} onSaved={updated => { onProfileChange(updated); setProfileOpen(false); }} onCancel={() => setProfileOpen(false)} />}
                {children}
            </main>
        </div>
    );
}
