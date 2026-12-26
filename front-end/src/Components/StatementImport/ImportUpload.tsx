import { FormEvent, RefObject, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuEye, LuEyeOff, LuFileUp, LuPlus } from 'react-icons/lu';
import { DEFAULT_CURRENCY } from '../../Utils/currency';
import BankEditor from '../BankEditor';
import { ReadProgress } from './ImportPages';
import { describeSavedMapping } from '../../Service/StatementParsers/SavedMapping';
import type { SavedBankMapping, StatementReadProgress } from '../Types/StatementImport';
import { Bank } from '../Types/Type';

interface ImportUploadProps {
    banks: Bank[];
    bankId: string;
    loadingBanks: boolean;
    bankError: string;
    savedMappings: SavedBankMapping[];
    deletingMappingId?: string;
    mappingError?: string;
    file: File | null;
    password: string;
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
    onDeleteMapping: (mappingId: string) => void;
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
        savedMappings,
        deletingMappingId,
        mappingError,
        file,
        password,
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
        onDeleteMapping,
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
                {hasSelectedBank && savedMappings.length > 0 && (
                    <details className="import-saved-mappings">
                        <summary>Saved column mappings ({savedMappings.length})</summary>
                        <ul className="import-matches">
                            {savedMappings.map(mapping => (
                                <li key={mapping._id}>
                                    <span>{describeSavedMapping(mapping)}</span>
                                    <button
                                        type="button"
                                        className="dashboard-text-action"
                                        disabled={reading || deletingMappingId === mapping._id}
                                        aria-label={`Delete saved mapping (${describeSavedMapping(mapping)})`}
                                        onClick={() => onDeleteMapping(mapping._id)}
                                    >
                                        {deletingMappingId === mapping._id ? 'Deleting…' : 'Delete'}
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {mappingError && <p role="alert" className="dashboard-field-error">{mappingError}</p>}
                    </details>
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
                    <p>Drop a file here or browse. Up to 10 MiB and 100 pages.</p>
                    <input
                        ref={pickerRef}
                        id="statement-file"
                        type="file"
                        accept="application/pdf,.pdf"
                        hidden
                        disabled={reading}
                        onChange={event => {
                            onChooseFiles(event.currentTarget.files);
                            event.currentTarget.value = '';
                        }}
                    />
                    <button
                        className="dashboard-secondary"
                        type="button"
                        disabled={reading}
                        onClick={() => pickerRef.current?.click()}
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
