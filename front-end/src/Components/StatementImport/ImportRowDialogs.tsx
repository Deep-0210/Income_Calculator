import { FormEvent, useState } from 'react';
import DatePickerField from '../DatePickerField';
import StatementImportDialog from '../StatementImportDialog';
import { PreviewRow, StatementRow } from '../Types/StatementImport';

const currencyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = (amount: number) => currencyFormatter.format(amount);

export function RowEditorDialog({
    row,
    onSave,
    onCancel,
}: {
    row: StatementRow;
    onSave: (row: StatementRow) => void;
    onCancel: () => void;
}) {
    const [amountDate, setAmountDate] = useState(row.amountDate);
    const [error, setError] = useState('');

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const amountText = String(data.get('amount') ?? '');
        const amount = Number(amountText);
        const description = String(data.get('description') ?? '').trim();
        const reference = String(data.get('reference') ?? '').trim();

        if (!/^\d{4}-\d{2}-\d{2}$/.test(amountDate)) {
            setError('Enter a valid calendar date.');
            return;
        }
        if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amountText) || amount < 0.01 || amount > 1_000_000_000) {
            setError('Enter a positive amount with up to two decimal places.');
            event.currentTarget.querySelector<HTMLInputElement>('#import-edit-amount')?.focus();
            return;
        }
        if (description.length > 500 || reference.length > 128) {
            setError('Use up to 500 characters for the description and 128 for the reference.');
            return;
        }

        onSave({
            ...row,
            amountDate,
            amount,
            description,
            reference: reference || undefined,
            amountType: data.get('direction') === 'Credit' ? 'Credit' : 'Debit',
        });
    }

    return (
        <StatementImportDialog title="Edit transaction" onCancel={onCancel}>
            <form className="import-form" onSubmit={submit}>
                <div className="import-edit-grid">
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
                            autoFocus
                        />
                    </div>
                    <div className="dashboard-field">
                        <label htmlFor="import-edit-type">Type</label>
                        <select id="import-edit-type" name="direction" className="dashboard-input" defaultValue={row.amountType}>
                            <option value="Credit">Income</option>
                            <option value="Debit">Expense</option>
                        </select>
                    </div>
                </div>
                <div className="dashboard-field">
                    <label htmlFor="import-edit-description">Description</label>
                    <textarea
                        id="import-edit-description"
                        name="description"
                        className="dashboard-input"
                        maxLength={500}
                        defaultValue={row.description}
                    />
                </div>
                <div className="import-edit-grid">
                    <div className="dashboard-field">
                        <label htmlFor="import-edit-amount">Amount (INR)</label>
                        <input
                            id="import-edit-amount"
                            name="amount"
                            className="dashboard-input"
                            inputMode="decimal"
                            defaultValue={row.amount || ''}
                            required
                        />
                    </div>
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
                {error && <p role="alert" className="dashboard-field-error">{error}</p>}
                <div className="dashboard-delete-actions">
                    <button className="dashboard-secondary" type="button" onClick={onCancel}>Cancel</button>
                    <button className="dashboard-primary" type="submit">Save row</button>
                </div>
            </form>
        </StatementImportDialog>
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
        <StatementImportDialog title="Review possible duplicate" onCancel={onCancel}>
            <p>Keeping this row creates an additional transaction. Compare it with the existing records first.</p>
            {duplicate.matchCount !== undefined && duplicate.matchCount > duplicate.matches.length && (
                <p>Showing {duplicate.matches.length} of {duplicate.matchCount} matching transactions.</p>
            )}
            <ul className="import-matches">
                {duplicate.matches.map(match => (
                    <li key={match.transactionId}>
                        <strong>{match.description || 'No description'}</strong>
                        <span>{match.amountDate} · {formatInr(match.amount)}</span>
                        {match.reference && <small>{match.reference}</small>}
                    </li>
                ))}
            </ul>
            <div className="dashboard-delete-actions">
                <button type="button" className="dashboard-secondary" autoFocus onClick={onCancel}>Cancel</button>
                <button type="button" className="dashboard-secondary" onClick={onExclude}>Exclude row</button>
                <button type="button" className="dashboard-primary" onClick={onKeepBoth}>Keep both</button>
            </div>
        </StatementImportDialog>
    );
}

export function ConfirmImportDialog({
    bankName,
    selectedCount,
    totals,
    excluded,
    canConfirm,
    onCancel,
    onConfirm,
}: {
    bankName: string;
    selectedCount: number;
    totals: { income: number; expense: number; net: number };
    excluded: number;
    canConfirm: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}) {
    return (
        <StatementImportDialog title="Confirm bank statement import" onCancel={onCancel}>
            <p>{bankName}</p>
            <dl className="import-totals">
                <div><dt>Selected transactions</dt><dd>{selectedCount}</dd></div>
                <div><dt>Income</dt><dd>{formatInr(totals.income)}</dd></div>
                <div><dt>Expenses</dt><dd>{formatInr(totals.expense)}</dd></div>
                <div><dt>Net</dt><dd>{formatInr(totals.net)}</dd></div>
                <div><dt>Excluded from this import</dt><dd>{excluded}</dd></div>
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
