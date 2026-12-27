import { FormEvent, RefObject, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuEye, LuEyeOff, LuFileUp, LuPlus } from 'react-icons/lu';
import { DEFAULT_CURRENCY } from '../../Utils/currency';
import BankEditor from '../BankEditor';
import { ReadProgress } from './ImportPages';
import type { StatementReadProgress } from '../Types/StatementImport';
import { Bank } from '../Types/Type';

interface ImportUploadProps {
    banks: Bank[];
    bankId: string;
    loadingBanks: boolean;
    bankError: string;
    file: File | null;
    password: string;
    passwordFeedback?: { message: string; incorrect: boolean };
    protectedPdf: boolean;
    showPassword: boolean;
    reading: boolean;
    progress: StatementReadProgress | null;
    error: string;
    pickerRef: RefObject<HTMLInputElement>;
    passwordRef: RefObject<HTMLInputElement>;
    onBankChange: (bankId: string) => void;
    onBankAdded: (bank: Bank) => void;
    onBankUpdated: (bank: Bank) => void;
    onBankDeleted: (bankId: string) => void;
    onRetryBanks: () => void;
    onChooseFiles: (files: FileList | null) => void;
    onClearDraft: () => void;
    onPasswordChange: (password: string) => void;
    onToggleShowPassword: () => void;
    onSubmit: (event: FormEvent) => void;
    onCancelReading: () => void;
}

export default function ImportUpload(props: ImportUploadProps) {
    const {
        banks,
        bankId,
        loadingBanks,
        bankError,
        file,
        password,
        passwordFeedback,
        protectedPdf,
        showPassword,
        reading,
        progress,
        error,
        pickerRef,
        passwordRef,
        onBankChange,
        onBankAdded,
        onBankUpdated,
        onBankDeleted,
        onRetryBanks,
        onChooseFiles,
        onClearDraft,
        onPasswordChange,
        onToggleShowPassword,
        onSubmit,
        onCancelReading,
    } = props;

    const [showAddBank, setShowAddBank] = useState(false);
    const [dragging, setDragging] = useState(false);
    const hasSelectedBank = banks.some(bank => bank._id === bankId);

    return (
        <section className="dashboard-panel import-panel import-upload" aria-labelledby="import-upload-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="import-upload-heading">Upload a statement</h2>
                    <p>Use a scanned or text-based statement matching your bank account currency. The PDF and its password stay in your browser.</p>
                </div>
            </div>

            <div className="dashboard-field">
                <div className="dashboard-field-heading">
                    <label htmlFor="statement-bank">Bank / account</label>
                    <button
                        type="button"
                        className="dashboard-text-action"
                        disabled={reading || loadingBanks}
                        onClick={() => setShowAddBank(value => !value)}
                    >
                        <LuPlus aria-hidden="true" /> Add bank
                    </button>
                </div>
                <select
                    form="statement-upload-form"
                    id="statement-bank"
                    className="dashboard-input"
                    value={bankId}
                    disabled={reading || loadingBanks}
                    required
                    onChange={event => onBankChange(event.target.value)}
                >
                    <option value="">{loadingBanks ? 'Loading saved banks…' : 'Select a bank / account'}</option>
                    {banks.map(bank => (
                        <option value={bank._id} key={bank._id}>
                            {bank.currency && bank.currency !== DEFAULT_CURRENCY ? `${bank.name} (${bank.currency})` : bank.name}
                        </option>
                    ))}
                </select>
                {bankError && (
                    <p role="alert" className="dashboard-field-error">
                        {bankError}{' '}
                        <button className="dashboard-text-action" type="button" onClick={onRetryBanks}>
                            Retry
                        </button>
                    </p>
                )}
            </div>

            {showAddBank && (
                <BankEditor
                    banks={banks}
                    onCancel={() => setShowAddBank(false)}
                    onAdded={bank => {
                        onBankAdded(bank);
                        setShowAddBank(false);
                    }}
                    onUpdated={onBankUpdated}
                    onDeleted={onBankDeleted}
                />
            )}

            <form id="statement-upload-form" className="import-form" onSubmit={onSubmit} aria-busy={reading}>
                <div
                    className="import-drop"
                    data-dragging={dragging}
                    data-disabled={reading || undefined}
                    onClick={() => {
                        if (!reading) pickerRef.current?.click();
                    }}
                    onDragOver={event => {
                        event.preventDefault();
                        if (!reading) setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={event => {
                        event.preventDefault();
                        setDragging(false);
                        onChooseFiles(event.dataTransfer.files);
                    }}
                >
                    <div className="import-upload-icon"><LuFileUp aria-hidden="true" /></div>
                    <strong>Choose a PDF bank statement</strong>
                    <p>Drop a file here or click anywhere to browse. Up to 10 MiB and 100 pages.</p>
                    <input
                        ref={pickerRef}
                        id="statement-file"
                        type="file"
                        accept="application/pdf,.pdf"
                        hidden
                        disabled={reading}
                        onClick={event => event.stopPropagation()}
                        onChange={event => {
                            onChooseFiles(event.currentTarget.files);
                            event.currentTarget.value = '';
                        }}
                    />
                    <button
                        className="dashboard-secondary"
                        type="button"
                        disabled={reading}
                        onClick={event => {
                            event.stopPropagation();
                            pickerRef.current?.click();
                        }}
                    >
                        Browse files
                    </button>
                </div>

                {file && (
                    <div className="import-file">
                        <div>
                            <strong>{file.name}</strong>
                            <span>{Math.max(1, Math.ceil(file.size / 1024))} KB</span>
                        </div>
                        <button
                            type="button"
                            className="dashboard-text-action"
                            disabled={reading}
                            onClick={onClearDraft}
                        >
                            Remove file
                        </button>
                    </div>
                )}

                {file && (
                    <div className="dashboard-field">
                        <label htmlFor="statement-password">
                            PDF password {protectedPdf ? '' : '(if required)'}
                        </label>
                        <div className="import-password">
                            <input
                                id="statement-password"
                                className="dashboard-input"
                                ref={passwordRef}
                                value={password}
                                type={showPassword ? 'text' : 'password'}
                                autoComplete="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                required={protectedPdf}
                                aria-invalid={passwordFeedback?.incorrect || undefined}
                                aria-describedby={passwordFeedback ? 'statement-password-feedback' : undefined}
                                readOnly={reading}
                                onChange={event => onPasswordChange(event.target.value)}
                            />
                            <button
                                type="button"
                                className="dashboard-secondary"
                                onClick={onToggleShowPassword}
                                aria-label={showPassword ? 'Hide PDF password' : 'Show PDF password'}
                            >
                                {showPassword ? <LuEyeOff aria-hidden="true" /> : <LuEye aria-hidden="true" />}
                            </button>
                        </div>
                        {passwordFeedback && (
                            <p id="statement-password-feedback" role={passwordFeedback.incorrect ? 'alert' : 'status'}
                                className={passwordFeedback.incorrect ? 'dashboard-field-error' : 'import-password-hint'}>
                                {passwordFeedback.message}
                            </p>
                        )}
                    </div>
                )}

                <p className="import-privacy">Your PDF and password are processed on this device.</p>

                {error && <p role="alert" className="import-warning">{error}</p>}

                {reading && <ReadProgress progress={progress} />}

                <div className="import-actions import-upload-actions">
                    {reading ? (
                        <button className="dashboard-secondary" type="button" onClick={onCancelReading}>
                            Cancel reading
                        </button>
                    ) : (
                        <Link to="/dashboard" className="dashboard-secondary">Cancel</Link>
                    )}
                    <button
                        className="dashboard-primary"
                        type="submit"
                        disabled={reading || !file || !hasSelectedBank || (protectedPdf && !password)}
                    >
                        Read statement
                    </button>
                </div>
            </form>
        </section>
    );
}
