import { ReactNode } from 'react';
import { LuArrowRightLeft, LuChartNoAxesCombined } from 'react-icons/lu';
import ThemeToggle from '../Theme';
import './CredentialsForm.css';

export default function AuthLayout({ children }: { children: ReactNode }) {
    return (
        <main className="auth-page">
            <div className="auth-theme-control"><ThemeToggle /></div>
            <aside className="auth-intro" aria-label="About Income Calculator">
                <div className="auth-brand">
                    <span className="auth-brand-icon"><img src="/logo192.png" alt="" width={44} height={44} /></span>
                    <span>Income Calculator</span>
                </div>
                <div className="auth-intro-copy">
                    <h2>Know where your <span>money goes.</span></h2>
                    <p>Keep your income and everyday spending organized in one place.</p>
                    <ul className="auth-features">
                        <li><span><LuArrowRightLeft aria-hidden="true" /></span>Record income and expenses</li>
                        <li><span><LuChartNoAxesCombined aria-hidden="true" /></span>Review your monthly totals</li>
                    </ul>
                </div>
                <div className="auth-intro-decoration" aria-hidden="true" />
            </aside>
            <section className="auth-main" aria-labelledby="auth-heading">
                <div className="auth-panel">{children}</div>
            </section>
        </main>
    );
}
