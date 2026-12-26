import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ParsedStatement } from './Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../Utils/currency';
import { mappingError, parseGenericStatement } from '../Service/StatementParsers/GenericStatement';
import { looksLikeDate } from '../Service/StatementParsers/GenericStatementDates';
import { ColumnMapping, GenericStatementDraft, readLayoutRows } from '../Service/StatementParsers/GenericStatementLayout';

export interface MappedStatement {
    layoutIndex: number;
    mapping: ColumnMapping;
}

interface Props {
    draft: GenericStatementDraft;
    initial: MappedStatement;
    currency?: CurrencyCode;
    notice?: string;
    onApply: (statement: Omit<ParsedStatement, 'statementHash'>, chosen: MappedStatement) => void;
    onCancel: () => void;
}

const columnLabels = {
    date: 'Transaction date', description: 'Description', reference: 'Reference', balance: 'Running balance',
    debit: 'Debit amount', credit: 'Credit amount', amount: 'Transaction amount', direction: 'Debit / credit indicator',
} as const;

export default function StatementColumnMapping({ draft, initial, currency = DEFAULT_CURRENCY, notice, onApply, onCancel }: Props) {
    const [layoutIndex, setLayoutIndex] = useState(initial.layoutIndex);
    const [mapping, setMapping] = useState(initial.mapping);
    const [error, setError] = useState('');
    const heading = useRef<HTMLHeadingElement>(null);
    const { columns } = draft.layouts[layoutIndex];
    const examples = useMemo(() => {
        const lines = readLayoutRows(draft, layoutIndex);
        const dated = lines.filter(row => row.cells.some(looksLikeDate));
        return (dated.length ? dated : lines).slice(0, 5);
    }, [draft, layoutIndex]);

    useEffect(() => { heading.current?.focus(); }, []);

    function selectColumn(field: keyof typeof columnLabels) {
        return (
            <div className="dashboard-field" key={field}>
                <label htmlFor={`statement-column-${field}`}>{columnLabels[field]}</label>
                <select id={`statement-column-${field}`} className="dashboard-input" value={mapping[field] ?? ''} onChange={event => {
                    const value = event.target.value;
                    setMapping(current => ({ ...current, [field]: value === '' ? undefined : Number(value) }));
                    setError('');
                }}>
                    <option value="">Select a column</option>
                    {columns.map((column, index) => <option value={index} key={index}>{index + 1}. {draft.redact(column.label)}</option>)}
                </select>
            </div>
        );
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        const message = mappingError(mapping);
        if (message) { setError(message); return; }
        try {
            onApply(parseGenericStatement(draft, layoutIndex, mapping, currency), { layoutIndex, mapping });
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not read rows with these columns.');
        }
    }

    return (
        <section className="dashboard-panel import-panel" aria-labelledby="statement-mapping-heading">
            <div className="import-section-heading">
                <div>
                    <h2 id="statement-mapping-heading" ref={heading} tabIndex={-1}>Match statement columns</h2>
                    <p>{draft.markedPage
                        ? `Match the columns in the marked area on page ${draft.markedPage}. This replaces the extracted rows on that page.`
                        : 'Use the example rows to match your bank’s columns. You’ll review the extracted transactions before saving.'}</p>
                </div>
            </div>
            {notice && <p className="import-saved-notice" role="status">{notice}</p>}
            <form className="import-form" onSubmit={submit}>
                {draft.layouts.length > 1 && <div className="dashboard-field">
                    <label htmlFor="statement-column-layout">Table layout</label>
                    <select id="statement-column-layout" className="dashboard-input" value={layoutIndex} onChange={event => {
                        const next = Number(event.target.value);
                        setLayoutIndex(next);
                        setMapping(draft.layouts[next].mapping);
                        setError('');
                    }}>
                        {draft.layouts.map((layout, index) => <option value={index} key={index}>
                            {layout.header ? `Page ${layout.header.page + 1}: ${layout.columns.map(column => draft.redact(column.label)).join(' · ')}` : 'Numbered columns from transaction rows'}
                        </option>)}
                    </select>
                </div>}
                <div className="import-mapping-example" tabIndex={0} role="region" aria-label="Example statement rows">
                    <table aria-label="Statement column samples">
                        <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{index + 1}. {draft.redact(column.label)}</th>)}</tr></thead>
                        <tbody>{examples.map(row => <tr key={`${row.page}-${row.line}`}>
                            {row.cells.map((value, index) => <td key={index}>{draft.redact(value) || '—'}</td>)}
                        </tr>)}</tbody>
                    </table>
                </div>
                <div className="import-mapping-fields">
                    {selectColumn('date')}
                    <div className="dashboard-field">
                        <label htmlFor="statement-date-order">Numeric date order</label>
                        <select id="statement-date-order" className="dashboard-input" value={mapping.dateOrder ?? ''} onChange={event => {
                            const value = event.target.value;
                            setMapping(current => ({ ...current, dateOrder: value === 'day-first' || value === 'month-first' || value === 'as-written' ? value : undefined }));
                            setError('');
                        }}>
                            <option value="">Choose date order</option>
                            <option value="as-written">Year first or written month</option>
                            <option value="day-first">Day first (DD/MM/YYYY)</option>
                            <option value="month-first">Month first (MM/DD/YYYY)</option>
                        </select>
                    </div>
                    {selectColumn('description')}
                    {selectColumn('reference')}
                    <div className="dashboard-field">
                        <label htmlFor="statement-amount-mode">How amounts are shown</label>
                        <select id="statement-amount-mode" className="dashboard-input" value={mapping.mode} onChange={event => {
                            const mode = event.target.value as ColumnMapping['mode'];
                            setMapping(current => ({ ...current, mode }));
                            setError('');
                        }}>
                            <option value="separate">Separate debit and credit columns</option>
                            <option value="typed">One amount with a debit or credit indicator column</option>
                            <option value="signed">One amount with signs or Dr/Cr suffixes</option>
                        </select>
                    </div>
                    {mapping.mode === 'separate' ? <>{selectColumn('debit')}{selectColumn('credit')}</> : selectColumn('amount')}
                    {mapping.mode === 'typed' && selectColumn('direction')}
                    {selectColumn('balance')}
                </div>
                {mapping.mode === 'signed' && <p>Negative amounts and Dr are expenses. Positive amounts and Cr are income.</p>}
                {error && <p className="import-warning" role="alert">{error}</p>}
                <div className="import-actions">
                    <button type="button" className="dashboard-secondary" onClick={onCancel}>Back</button>
                    <button type="submit" className="dashboard-primary">Review mapped transactions</button>
                </div>
            </form>
        </section>
    );
}
