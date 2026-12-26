import { ComponentPropsWithRef, ReactNode, useState } from 'react';
import { LuCircle, LuCircleCheck, LuEye, LuEyeOff, LuLockKeyhole } from 'react-icons/lu';
import { passwordRequirements } from '../Validation/Credentials';
import { RegistrationCredentials } from './Types/Type';

interface PasswordFieldProps {
    label: string;
    input: ComponentPropsWithRef<'input'> & { id: string };
    error?: string | false;
    action?: ReactNode;
    checklist?: RegistrationCredentials;
    includeName?: boolean;
}

export default function PasswordField({ label, input, error, action, checklist, includeName = true }: PasswordFieldProps) {
    const [visible, setVisible] = useState(false);
    const requirementsId = `${input.id}-requirements`;
    const errorId = `${input.id}-error`;
    const nameHintId = `${input.id}-name-hint`;
    const descriptions = [checklist && requirementsId, checklist && !includeName && nameHintId, error && errorId].filter(Boolean).join(' ');

    return (
        <div className="auth-field">
            <div className="auth-field-heading">
                <label htmlFor={input.id}>{label}</label>
                {action}
            </div>
            <div className="auth-input" data-invalid={!!error}>
                <LuLockKeyhole aria-hidden="true" className="auth-field-icon" />
                <input {...input} type={visible ? 'text' : 'password'} autoCapitalize="none" spellCheck={false} required
                    aria-invalid={!!error} aria-describedby={descriptions || undefined} />
                <button type="button" className="auth-password-toggle" aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onClick={() => setVisible(value => !value)}>
                    {visible ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
                </button>
            </div>
            {checklist && (
                <>
                    <ul id={requirementsId} className="auth-password-requirements" aria-label="Password requirements">
                        {passwordRequirements(includeName).map(requirement => {
                            const met = !!checklist.password && requirement.check(checklist);
                            return (
                                <li key={requirement.label} data-met={met}>
                                    {met ? <LuCircleCheck aria-hidden="true" /> : <LuCircle aria-hidden="true" />}
                                    <span><span className="sr-only">{met ? 'Met: ' : 'Not met: '}</span>{requirement.label}</span>
                                </li>
                            );
                        })}
                    </ul>
                    {!includeName && <p id={nameHintId} className="auth-verify-expiry">Keep your name out of your password as well.</p>}
                </>
            )}
            {error && <p id={errorId} role="alert" className="auth-field-error">{error}</p>}
        </div>
    );
}
