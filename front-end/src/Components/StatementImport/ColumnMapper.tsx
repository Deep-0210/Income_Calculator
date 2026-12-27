import { FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    mappingError,
    parseGenericStatement,
} from '../../Service/StatementParsers/GenericStatement';
import {
    ColumnMapping,
    GenericStatementDraft,
    readLayoutRows,
} from '../../Service/StatementParsers/GenericStatementLayout';
import { buildSavedMappingPayload } from '../../Service/StatementParsers/SavedMapping';
import {
    CurrencyCode,
    formatMoney,
} from '../../Utils/currency';
import {
    ParsedStatement,
    SavedMappingPayload,
} from '../Types/StatementImport';

interface ColumnMapperProps {
    draft: GenericStatementDraft;
    bankName: string;
    bankCurrency: CurrencyCode;
    statementHash: string;
    canSaveMapping: boolean;
    hasPdfSession?: boolean;
    onOpenPdfSelector?: () => void;
    onCancel: () => void;
    onApply: (statement: ParsedStatement, savedMapping?: SavedMappingPayload) => Promise<void> | void;
}

const DATE_ORDER_CHOICES: { value: NonNullable<ColumnMapping['dateOrder']>; label: string }[] = [
    { value: 'day-first', label: 'Day first (DD/MM/YYYY)' },
    { value: 'month-first', label: 'Month first (MM/DD/YYYY)' },
    { value: 'as-written', label: 'Year first or text (YYYY-MM-DD / 15 Jun 2026)' },
];

const MODE_CHOICES: { value: ColumnMapping['mode']; label: string }[] = [
    { value: 'separate', label: 'Separate Debit and Credit columns' },
    { value: 'signed', label: 'Single signed Amount column (+/-)' },
    { value: 'typed', label: 'Single Amount column + Debit/Credit type column' },
];

function parseOptionalIndex(value: string): number | undefined {
    if (!value) return undefined;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function defaultMappingFor(layout: GenericStatementDraft['layouts'][number]): ColumnMapping {
    return {
        date: layout.mapping.date,
        description: layout.mapping.description,
        reference: layout.mapping.reference,
        debit: layout.mapping.debit,
        credit: layout.mapping.credit,
        amount: layout.mapping.amount,
        direction: layout.mapping.direction,
        balance: layout.mapping.balance,
        mode: layout.mapping.mode,
        dateOrder: layout.mapping.dateOrder,
    };
}

export default function ColumnMapper({
    draft,
    bankName,
    bankCurrency,
    statementHash,
    canSaveMapping,
    hasPdfSession,
    onOpenPdfSelector,
    onCancel,
    onApply,
}: ColumnMapperProps) {
    const idPrefix = useId();
    const headingId = `${idPrefix}-heading`;
    const sampleCaptionId = `${idPrefix}-sample`;
    const layoutSelectId = `${idPrefix}-layout`;
    const dateSelectId = `${idPrefix}-date`;
    const descriptionSelectId = `${idPrefix}-description`;
    const referenceSelectId = `${idPrefix}-reference`;
    const balanceSelectId = `${idPrefix}-balance`;
    const debitSelectId = `${idPrefix}-debit`;
    const creditSelectId = `${idPrefix}-credit`;
    const amountSelectId = `${idPrefix}-amount`;
    const directionSelectId = `${idPrefix}-direction`;
    const saveCheckboxId = `${idPrefix}-save`;
    const headingRef = useRef<HTMLHeadingElement>(null);

    const [layoutIndex, setLayoutIndex] = useState(0);
    const activeLayout = draft.layouts[layoutIndex] ?? draft.layouts[0];
    const [mapping, setMapping] = useState<ColumnMapping>(() => defaultMappingFor(activeLayout));
    const [saveLayout, setSaveLayout] = useState(canSaveMapping);
    const [submittedError, setSubmittedError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        headingRef.current?.focus();
    }, []);

    const sampleRows = useMemo(() => {
        const rows = readLayoutRows(draft, layoutIndex);
        const populated = rows.filter(row => row.cells.filter(Boolean).length >= 2);
        return (populated.length ? populated : rows).slice(0, 6);
    }, [draft, layoutIndex]);

    const preview = useMemo<{ statement?: Omit<ParsedStatement, 'statementHash'>; error?: string }>(() => {
        const validationError = mappingError(mapping);
        if (validationError) return { error: validationError };
        try {
            return { statement: parseGenericStatement(draft, layoutIndex, mapping, bankCurrency) };
        } catch (error) {
            return { error: error instanceof Error ? error.message : 'Check the selected columns against the sample rows.' };
        }
    }, [draft, layoutIndex, mapping, bankCurrency]);

    function handleLayoutChange(nextIndex: number) {
        setLayoutIndex(nextIndex);
        const nextLayout = draft.layouts[nextIndex] ?? draft.layouts[0];
        setMapping(defaultMappingFor(nextLayout));
        setSubmittedError('');
    }

    function updateMapping(patch: Partial<ColumnMapping>) {
        setMapping(previous => ({ ...previous, ...patch }));
        setSubmittedError('');
    }

    async function handleSubmit(event: FormEvent) {
        event.preventDefault();
        if (submitting) return;
        const validationError = mappingError(mapping);
        if (validationError) {
            setSubmittedError(validationError);
            return;
        }
        if (preview.error || !preview.statement) {
            setSubmittedError(preview.error ?? 'Could not read transactions with these columns.');
            return;
        }
        setSubmitting(true);
        setSubmittedError('');
        try {
            const payload = saveLayout && canSaveMapping && activeLayout.columns.length >= 2 && activeLayout.columns.length <= 14
                ? buildSavedMappingPayload(activeLayout, mapping)
                : undefined;
            await onApply({ ...preview.statement, statementHash }, payload);
        } catch (error) {
            setSubmittedError(error instanceof Error ? error.message : 'Could not apply this column mapping.');
        } finally {
            setSubmitting(false);
        }
    }

    const columns = activeLayout.columns;
    const readyToPreview = !mappingError(mapping);

    return (
        <section className="dashboard-panel import-panel import-mapper">
            <div className="import-section-heading">
                <div>
                    <h2 id={headingId} ref={headingRef} tabIndex={-1}>Match statement columns</h2>
                    <p>
                        Choose which columns hold transaction dates, descriptions, and amounts for <strong>{bankName}</strong>.
                    </p>
                </div>
                {hasPdfSession && onOpenPdfSelector && (
                    <button
                        type="button"
                        className="dashboard-secondary"
                        disabled={submitting}
                        onClick={onOpenPdfSelector}
                    >
                        Select table on PDF
                    </button>
                )}
            </div>

            {draft.layouts.length > 1 && (
                <div className="dashboard-field import-mapper-layout-field">
                    <label htmlFor={layoutSelectId}>Detected table structure</label>
                    <select
                        id={layoutSelectId}
                        className="dashboard-input"
                        value={layoutIndex}
                        onChange={event => handleLayoutChange(Number(event.target.value))}
                    >
                        {draft.layouts.map((layout, index) => (
                            <option key={index} value={index}>
                                {layout.hasHeader
                                    ? `Header row (${layout.columns.map(col => col.label).join(' · ')})`
                                    : `Numbered columns (${layout.columns.length} columns)`}
                            </option>
                        ))}
                    </select>
                </div>
            )}

            <div className="import-mapper-table-wrap" tabIndex={0} role="region" aria-labelledby={sampleCaptionId}>
                <table className="import-table import-mapper-table">
                    <caption id={sampleCaptionId} className="import-mapper-caption">
                        Sample rows extracted from this file ({sampleRows.length} shown)
                    </caption>
                    <thead>
                        <tr>
                            {columns.map((column, index) => (
                                <th scope="col" key={index}>
                                    <span className="import-mapper-col-num">Col {index + 1}</span>
                                    {column.label || `Column ${index + 1}`}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {sampleRows.map(row => (
                            <tr key={`${row.page}-${row.line}`}>
                                {columns.map((_column, index) => (
                                    <td key={index}>{row.cells[index] || '—'}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <form className="import-form" aria-labelledby={headingId} onSubmit={handleSubmit}>
                <div className="import-mapper-grid">
                    <div className="dashboard-field">
                        <label htmlFor={dateSelectId}>
                            Transaction date column <span aria-hidden="true">*</span>
                        </label>
                        <select
                            id={dateSelectId}
                            name="dateColumn"
                            className="dashboard-input"
                            required
                            value={mapping.date ?? ''}
                            onChange={event => updateMapping({ date: parseOptionalIndex(event.target.value) })}
                        >
                            <option value="">Choose column...</option>
                            {columns.map((column, index) => (
                                <option key={index} value={index}>
                                    Col {index + 1}: {column.label || `Column ${index + 1}`}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="dashboard-field">
                        <label htmlFor={descriptionSelectId}>Description column</label>
                        <select
                            id={descriptionSelectId}
                            name="descriptionColumn"
                            className="dashboard-input"
                            value={mapping.description ?? ''}
                            onChange={event => updateMapping({ description: parseOptionalIndex(event.target.value) })}
                        >
                            <option value="">None</option>
                            {columns.map((column, index) => (
                                <option key={index} value={index}>
                                    Col {index + 1}: {column.label || `Column ${index + 1}`}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="dashboard-field">
                        <label htmlFor={referenceSelectId}>Reference / cheque column</label>
                        <select
                            id={referenceSelectId}
                            name="referenceColumn"
                            className="dashboard-input"
                            value={mapping.reference ?? ''}
                            onChange={event => updateMapping({ reference: parseOptionalIndex(event.target.value) })}
                        >
                            <option value="">None</option>
                            {columns.map((column, index) => (
                                <option key={index} value={index}>
                                    Col {index + 1}: {column.label || `Column ${index + 1}`}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="dashboard-field">
                        <label htmlFor={balanceSelectId}>Running balance column</label>
                        <select
                            id={balanceSelectId}
                            name="balanceColumn"
                            className="dashboard-input"
                            value={mapping.balance ?? ''}
                            onChange={event => updateMapping({ balance: parseOptionalIndex(event.target.value) })}
                        >
                            <option value="">None</option>
                            {columns.map((column, index) => (
                                <option key={index} value={index}>
                                    Col {index + 1}: {column.label || `Column ${index + 1}`}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="import-mapper-fieldsets">
                    <fieldset className="import-mapper-fieldset">
                        <legend>Date format <span aria-hidden="true">*</span></legend>
                        <div className="import-mapper-radios">
                            {DATE_ORDER_CHOICES.map(choice => (
                                <label key={choice.value} className="import-mapper-radio">
                                    <input
                                        type="radio"
                                        name="dateOrder"
                                        value={choice.value}
                                        checked={mapping.dateOrder === choice.value}
                                        onChange={() => updateMapping({ dateOrder: choice.value })}
                                    />
                                    <span>{choice.label}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset className="import-mapper-fieldset">
                        <legend>Amount style <span aria-hidden="true">*</span></legend>
                        <div className="import-mapper-radios">
                            {MODE_CHOICES.map(choice => (
                                <label key={choice.value} className="import-mapper-radio">
                                    <input
                                        type="radio"
                                        name="amountMode"
                                        value={choice.value}
                                        checked={mapping.mode === choice.value}
                                        onChange={() => updateMapping({ mode: choice.value })}
                                    />
                                    <span>{choice.label}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                </div>

                {mapping.mode === 'separate' ? (
                    <div className="import-mapper-grid">
                        <div className="dashboard-field">
                            <label htmlFor={debitSelectId}>Debit / withdrawal column</label>
                            <select
                                id={debitSelectId}
                                className="dashboard-input"
                                value={mapping.debit ?? ''}
                                onChange={event => updateMapping({ debit: parseOptionalIndex(event.target.value) })}
                            >
                                <option value="">None</option>
                                {columns.map((column, index) => (
                                    <option key={index} value={index}>
                                        Col {index + 1}: {column.label || `Column ${index + 1}`}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="dashboard-field">
                            <label htmlFor={creditSelectId}>Credit / deposit column</label>
                            <select
                                id={creditSelectId}
                                className="dashboard-input"
                                value={mapping.credit ?? ''}
                                onChange={event => updateMapping({ credit: parseOptionalIndex(event.target.value) })}
                            >
                                <option value="">None</option>
                                {columns.map((column, index) => (
                                    <option key={index} value={index}>
                                        Col {index + 1}: {column.label || `Column ${index + 1}`}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                ) : (
                    <div className="import-mapper-grid">
                        <div className="dashboard-field">
                            <label htmlFor={amountSelectId}>
                                Amount column <span aria-hidden="true">*</span>
                            </label>
                            <select
                                id={amountSelectId}
                                className="dashboard-input"
                                required
                                value={mapping.amount ?? ''}
                                onChange={event => updateMapping({ amount: parseOptionalIndex(event.target.value) })}
                            >
                                <option value="">Choose column...</option>
                                {columns.map((column, index) => (
                                    <option key={index} value={index}>
                                        Col {index + 1}: {column.label || `Column ${index + 1}`}
                                    </option>
                                ))}
                            </select>
                        </div>
                        {mapping.mode === 'typed' && (
                            <div className="dashboard-field">
                                <label htmlFor={directionSelectId}>
                                    Debit/Credit indicator column <span aria-hidden="true">*</span>
                                </label>
                                <select
                                    id={directionSelectId}
                                    className="dashboard-input"
                                    required
                                    value={mapping.direction ?? ''}
                                    onChange={event => updateMapping({ direction: parseOptionalIndex(event.target.value) })}
                                >
                                    <option value="">Choose column...</option>
                                    {columns.map((column, index) => (
                                        <option key={index} value={index}>
                                            Col {index + 1}: {column.label || `Column ${index + 1}`}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}
                    </div>
                )}

                {readyToPreview && preview.statement && (
                    <div className="import-mapper-preview" aria-live="polite">
                        <strong>
                            Preview: {preview.statement.rows.length} {preview.statement.rows.length === 1 ? 'transaction' : 'transactions'} ready
                        </strong>
                        <ul className="import-mapper-preview-list">
                            {preview.statement.rows.slice(0, 3).map(row => (
                                <li key={row.sourceRowId}>
                                    <span>{row.amountDate}</span>
                                    <span className="import-mapper-preview-desc">{row.description || '—'}</span>
                                    <span className={row.amountType === 'Credit' ? 'import-amount-credit' : 'import-amount-debit'}>
                                        {row.amountType === 'Debit' ? '−' : '+'}{formatMoney(row.amount, bankCurrency)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {canSaveMapping && (
                    <div className="import-mapper-save">
                        <input
                            id={saveCheckboxId}
                            type="checkbox"
                            checked={saveLayout}
                            onChange={event => setSaveLayout(event.target.checked)}
                        />
                        <label htmlFor={saveCheckboxId}>
                            Remember this column layout for {bankName}
                        </label>
                    </div>
                )}

                {submittedError && (
                    <p role="alert" className="import-warning">
                        {submittedError}
                    </p>
                )}

                <div className="import-actions import-upload-actions">
                    <button type="button" className="dashboard-secondary" disabled={submitting} onClick={onCancel}>
                        Back to upload
                    </button>
                    <button type="submit" className="dashboard-primary" disabled={submitting}>
                        {submitting ? 'Applying columns...' : 'Use these columns'}
                    </button>
                </div>
            </form>
        </section>
    );
}
