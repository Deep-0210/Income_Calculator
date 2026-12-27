import { FormEvent, RefObject, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuEye, LuEyeOff, LuFileUp, LuPlus } from 'react-icons/lu';
import { DEFAULT_CURRENCY } from '../../Utils/currency';
import BankEditor from '../BankEditor';
import { ReadProgress } from './ImportPages';
import { DEFAULT_OCR_LANGUAGE, OCR_LANGUAGES, type OcrLanguage, type StatementReadProgress } from '../Types/StatementImport';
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
    ocrLanguage?: OcrLanguage;
    ocrRetryHint?: boolean;
    reading: boolean;
    progress: StatementReadProgress | null;
    error: string;
    canMapManually?: boolean;
    canMarkPdfTable?: boolean;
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
    onOcrLanguageChange?: (language: OcrLanguage) => void;
    onOpenColumnMapper?: () => void;
    onOpenMarkTable?: () => void;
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
        ocrLanguage = DEFAULT_OCR_LANGUAGE,
        ocrRetryHint = false,
        reading,
        progress,
        error,
        canMapManually,
        canMarkPdfTable,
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
        onOcrLanguageChange,
        onOpenColumnMapper,
        onOpenMarkTable,
        onSubmit,
        onCancelReading,
    } = props;

    const [showAddBank, setShowAddBank] = useState(false);
    const [dragging, setDragging] = useState(false);
    const selectedBank = banks.find(bank => bank._id === bankId);
    const hasSelectedBank = Boolean(selectedBank);
    const selectedOcrLabel = OCR_LANGUAGES.find(item => item.code === ocrLanguage)?.label ?? ocrLanguage;
    const showOcrRetryHint = Boolean(ocrRetryHint && error && !reading);
    const supportsOcr = Boolean(
        file && (
            /\.(?:pdf|png|jpe?g|webp)$/i.test(file.name)
            || ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)
        ),
    );

    return (
        <section className="dashboard-panel import-panel import-upload" aria-labelledby="import-upload-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="import-upload-heading">Upload a statement</h2>
                    <p>Use a CSV export or text/scanned PDF matching your bank account currency. Your file and password stay in your browser.</p>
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
                    <strong>Choose a PDF, CSV, Excel, TXT, OFX/MT940, or image statement</strong>
                    <p>Drop a file here or click anywhere to browse. Supports PDF (100 pages), CSV/TSV, XLS/XLSX/ODS, TXT, OFX/QFX/QIF/MT940, and PNG/JPEG screenshots.</p>
                    <input
                        ref={pickerRef}
                        id="statement-file"
                        type="file"
                        accept=".pdf,.csv,.tsv,.txt,.xls,.xlsx,.ods,.ofx,.qfx,.qif,.mt940,.sta,.940,.png,.jpg,.jpeg,.webp,application/pdf,text/csv,text/tab-separated-values,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet,application/x-ofx,image/png,image/jpeg,image/webp"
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

                {supportsOcr && onOcrLanguageChange && (
                    <div className="dashboard-field">
                        <label htmlFor="statement-ocr-language">Scan / OCR language</label>
                        <span id="statement-ocr-hint" className="import-password-hint">
                            Used only for scanned PDFs or images. English works offline; other languages download once into browser storage when scanned.
                        </span>
                        <select
                            id="statement-ocr-language"
                            name="ocrLanguage"
                            className="dashboard-input"
                            value={ocrLanguage}
                            disabled={reading}
                            data-needs-attention={showOcrRetryHint || undefined}
                            aria-describedby={showOcrRetryHint ? 'statement-ocr-hint statement-ocr-retry-hint' : 'statement-ocr-hint'}
                            onChange={event => onOcrLanguageChange(event.target.value as OcrLanguage)}
                        >
                            {OCR_LANGUAGES.map(language => (
                                <option key={language.code} value={language.code}>
                                    {language.label}
                                </option>
                            ))}
                        </select>
                        {showOcrRetryHint && (
                            <p id="statement-ocr-retry-hint" className="import-ocr-retry-hint">
                                Scanned text could not be read clearly with {selectedOcrLabel}. If this statement is in another language, choose it above and click Read statement again.
                            </p>
                        )}
                    </div>
                )}

                <p className="import-privacy">Your statement file and password are processed on this device.</p>

                {error && <p role="alert" className="import-warning">{error}</p>}

                {error && (canMapManually || canMarkPdfTable) && !reading && (
                    <div className="import-recovery-bar">
                        <div className="import-recovery-text">
                            <strong>Unfamiliar statement format?</strong>
                            <span>
                                Map columns manually or outline the table once for {selectedBank?.name ?? 'this bank'}.
                            </span>
                        </div>
                        <div className="import-actions">
                            {canMapManually && onOpenColumnMapper && (
                                <button type="button" className="dashboard-secondary" onClick={onOpenColumnMapper}>
                                    Map columns manually
                                </button>
                            )}
                            {canMarkPdfTable && onOpenMarkTable && (
                                <button type="button" className="dashboard-secondary" onClick={onOpenMarkTable}>
                                    Select table on PDF
                                </button>
                            )}
                        </div>
                    </div>
                )}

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
