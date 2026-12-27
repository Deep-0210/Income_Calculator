import { FormEvent, useState } from 'react';
import { amountPatternForCurrency, CurrencyCode, currencyExponent, DEFAULT_CURRENCY, formatMoney, toMinorUnitString } from '../../Utils/currency';
import DatePickerField from '../DatePickerField';
import StatementImportDialog from '../StatementImportDialog';
import { PreviewRow, StatementRow } from '../Types/StatementImport';

export const formatInr = (amount: number, currency: CurrencyCode = DEFAULT_CURRENCY) => (
    formatMoney(amount, currency, false)
);

export interface RowEditOptions {
    applyToSimilar?: boolean;
    editNext?: boolean;
}

export function RowEditorDialog({
    row,
    currency = DEFAULT_CURRENCY,
    runningPaise,
    suggestedDescription,
    similarCount = 0,
    hasNext = false,
    onSave,
    onCancel,
}: {
    row: StatementRow;
    currency?: CurrencyCode;
    runningPaise?: number;
    suggestedDescription?: string;
    similarCount?: number;
    hasNext?: boolean;
    onSave: (row: StatementRow, runningPaise?: number, options?: RowEditOptions) => void;
    onCancel: () => void;
}) {
    return (
        <StatementImportDialog title="Edit transaction" onCancel={onCancel}>
            <StatementRowForm
                key={row.sourceRowId}
                row={row}
                currency={currency}
                runningPaise={runningPaise}
                suggestedDescription={suggestedDescription}
                similarCount={similarCount}
                hasNext={hasNext}
                onSave={onSave}
                onCancel={onCancel}
            />
        </StatementImportDialog>
    );
}

export function StatementRowForm({
    row,
    currency = DEFAULT_CURRENCY,
    recover = false,
    runningPaise,
    suggestedDescription,
    similarCount = 0,
    hasNext = false,
    onSave,
    onCancel,
}: {
    row: StatementRow;
    currency?: CurrencyCode;
    recover?: boolean;
    runningPaise?: number;
    suggestedDescription?: string;
    similarCount?: number;
    hasNext?: boolean;
    onSave: (row: StatementRow, runningPaise?: number, options?: RowEditOptions) => void;
    onCancel: () => void;
}) {
    const [amountDate, setAmountDate] = useState(row.amountDate);
    const [description, setDescription] = useState(row.description);
    const [applyToSimilar, setApplyToSimilar] = useState(false);
    const [error, setError] = useState('');
    const includeBalance = /-m/.test(row.sourceRowId);
    const exponent = currencyExponent(currency);
    const factor = 10 ** exponent;
    const minAmount = 1 / factor;

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const amountText = String(data.get('amount') ?? '');
        const amount = Number(amountText);
        const nextDescription = description.trim();
        const reference = String(data.get('reference') ?? '').trim();
        const direction = data.get('direction');
        const balance = String(data.get('running-balance') ?? '').trim();
        const paise = balance ? Math.round(Number(balance) * factor) : undefined;
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const editNext = !recover && hasNext && submitter?.value === 'next';

        const date = new Date(`${amountDate}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(amountDate) || amountDate < '1900-01-01'
            || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== amountDate) {
            setError('Enter a valid calendar date.');
            return;
        }
        if (!amountPatternForCurrency(currency).test(amountText) || amount < minAmount || amount > 1_000_000_000) {
            setError(exponent === 0
                ? `Enter a positive whole-number ${currency} amount.`
                : `Enter a positive amount with up to ${exponent} decimal places.`);
            event.currentTarget.querySelector<HTMLInputElement>('#import-edit-amount')?.focus();
            return;
        }
        if (nextDescription.length > 500 || (recover && reference.length > 128)) {
            setError(recover
                ? 'Use up to 500 characters for the description and 128 for the reference.'
                : 'Use up to 500 characters for the description.');
            return;
        }
        if (direction !== 'Credit' && direction !== 'Debit') {
            setError('Choose credit or debit for this transaction.');
            return;
        }
        const balancePattern = exponent === 0
            ? /^-?\d+$/
            : new RegExp(`^-?(?:\\d+(?:\\.\\d{1,${exponent}})?|\\.\\d{1,${exponent}})$`);
        if (balance && (!balancePattern.test(balance) || !Number.isSafeInteger(paise))) {
            setError(`Enter a running balance with up to ${exponent} decimal places.`);
            return;
        }

        onSave({
            ...row,
            amountDate,
            amount,
            amountMinor: toMinorUnitString(amount, currency),
            description: nextDescription,
            reference: recover ? reference || undefined : row.reference,
            amountType: direction,
        }, paise, { applyToSimilar, editNext });
    }

    const descriptionField = (
        <div className="dashboard-field">
            <div className="import-dialog-field-header">
                <label htmlFor="import-edit-description">Description</label>
                {!recover && <small className="import-dialog-shortcut">Ctrl+Enter to save</small>}
            </div>
            <textarea
                id="import-edit-description"
                name="description"
                className="dashboard-input"
                maxLength={500}
                value={description}
                autoFocus={!recover}
                onChange={event => setDescription(event.target.value)}
                onKeyDown={event => {
                    if (!recover && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                    }
                }}
            />
            {!recover && suggestedDescription && description.trim() !== suggestedDescription && (
                <button
                    type="button"
                    className="dashboard-text-action import-dialog-suggestion"
                    onClick={() => setDescription(suggestedDescription)}
                >
                    Fill suggested: "{suggestedDescription}"
                </button>
            )}
        </div>
    );

    const amountField = (
        <div className="dashboard-field">
            <label htmlFor="import-edit-amount">Amount ({currency})</label>
            <input
                id="import-edit-amount"
                name="amount"
                className="dashboard-input"
                inputMode="decimal"
                defaultValue={row.amount || ''}
                required
                autoFocus={recover}
            />
        </div>
    );

    return (
        <form className="import-form" onSubmit={submit}>
            {!recover && descriptionField}
            <div className={`import-edit-grid${recover ? '' : ' import-edit-grid-3'}`}>
                <div className="dashboard-field">
                    <label htmlFor="import-edit-date">Date</label>
                    <DatePickerField
                        id="import-edit-date"
                        name="date"
                        minDate="1900-01-01"
                        maxDate="9999-12-31"
                        value={amountDate}
                        onChange={setAmountDate}
                        required
                    />
                </div>
                <div className="dashboard-field">
                    <label htmlFor="import-edit-type">Type</label>
                    <select id="import-edit-type" name="direction" className="dashboard-input" required defaultValue={recover ? '' : row.amountType}>
                        {recover && <option value="" disabled>Choose credit or debit</option>}
                        <option value="Credit">Credit</option>
                        <option value="Debit">Debit</option>
                    </select>
                </div>
                {!recover && amountField}
            </div>
            {recover && (
                <>
                    {descriptionField}
                    <div className="import-edit-grid">
                        {amountField}
                        <div className="dashboard-field">
                            <label htmlFor="import-edit-reference">Reference (optional)</label>
                            <input
                                id="import-edit-reference"
                                name="reference"
                                className="dashboard-input"
                                maxLength={128}
                                defaultValue={row.reference}
                            />
                        </div>
                    </div>
                </>
            )}
            {includeBalance && (
                <div className="dashboard-field">
                    <label htmlFor="import-running-balance">Running balance after this row (optional)</label>
                    <input id="import-running-balance" name="running-balance" className="dashboard-input" inputMode="decimal"
                        defaultValue={runningPaise === undefined ? '' : (runningPaise / factor).toFixed(exponent)} />
                </div>
            )}
            {!recover && similarCount > 0 && (
                <label className="import-check">
                    <input
                        type="checkbox"
                        checked={applyToSimilar}
                        onChange={event => setApplyToSimilar(event.target.checked)}
                    />
                    Also apply description to {similarCount} matching {similarCount === 1 ? 'transaction' : 'transactions'}
                </label>
            )}
            {error && <p role="alert" className="dashboard-field-error">{error}</p>}
            <div className="dashboard-delete-actions">
                <button className="dashboard-secondary" type="button" onClick={onCancel}>Cancel</button>
                {!recover && hasNext && (
                    <button className="dashboard-secondary" type="submit" value="next" name="saveAction">
                        Save &amp; next
                    </button>
                )}
                <button className="dashboard-primary" type="submit">{recover ? 'Add to review' : 'Save row'}</button>
            </div>
        </form>
    );
}

export function DuplicateReviewDialog({
    duplicate,
    onCancel,
    onExclude,
    onKeepBoth,
}: {
    duplicate: PreviewRow;
    onCancel: () => void;
    onExclude: () => void;
    onKeepBoth: () => void;
}) {
    return (
        <StatementImportDialog title={duplicate.sourceConflict ? 'Review matching source line' : 'Review possible duplicate'} onCancel={onCancel}>
            <p>{duplicate.sourceConflict ? 'A saved transaction uses this part of the PDF. Compare the entries and update the saved transaction if needed.'
                : 'Keeping this row creates an additional transaction. Compare it with the existing records first.'}</p>
            {duplicate.matchCount !== undefined && duplicate.matchCount > duplicate.matches.length && (
                <p>Showing {duplicate.matches.length} of {duplicate.matchCount} matching transactions.</p>
            )}
            <ul className="import-matches">
                {duplicate.matches.map(match => (
                    <li key={match.transactionId}>
                        <strong>{match.description || 'No description'}</strong>
                        <span>{match.amountDate} · {formatMoney(match.amount, match.currency ?? DEFAULT_CURRENCY)}</span>
                        {match.reference && <small>{match.reference}</small>}
                        {duplicate.sourceConflict && <a className="dashboard-text-action"
                            href={`/dashboard?edit=${encodeURIComponent(match.transactionId)}`}
                            target="_blank" rel="noopener noreferrer">Edit saved transaction</a>}
                    </li>
                ))}
            </ul>
            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={onCancel}>Cancel</button>
                <button type="button" className="dashboard-secondary" onClick={onExclude}>Exclude row</button>
                {!duplicate.sourceConflict && <button type="button" className="dashboard-primary" onClick={onKeepBoth}>Keep both</button>}
            </div>
        </StatementImportDialog>
    );
}

export function ConfirmImportDialog({
    bankName,
    currency = DEFAULT_CURRENCY,
    selectedCount,
    totals,
    excluded,
    excludedPages,
    canConfirm,
    onCancel,
    onConfirm,
}: {
    bankName: string;
    currency?: CurrencyCode;
    selectedCount: number;
    totals: { income: number; expense: number; net: number };
    excluded: number;
    excludedPages: number;
    canConfirm: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    return (
        <StatementImportDialog title="Confirm bank statement import" onCancel={onCancel}>
            <p>{bankName}</p>
            <dl className="import-totals">
                <div><dt>Selected transactions</dt><dd>{selectedCount}</dd></div>
                <div><dt>Currency</dt><dd>{currency}</dd></div>
                <div><dt>Income</dt><dd>{formatInr(totals.income, currency)}</dd></div>
                <div><dt>Expenses</dt><dd>{formatInr(totals.expense, currency)}</dd></div>
                <div><dt>Net</dt><dd>{formatInr(totals.net, currency)}</dd></div>
                <div><dt>Excluded from this import</dt><dd>{excluded}</dd></div>
                {excludedPages > 0 && <div><dt>Excluded pages</dt><dd>{excludedPages}</dd></div>}
            </dl>
            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={onCancel}>Cancel</button>
                <button type="button" className="dashboard-primary" disabled={!canConfirm} onClick={onConfirm}>
                    Confirm import
                </button>
            </div>
        </StatementImportDialog>
    );
}
