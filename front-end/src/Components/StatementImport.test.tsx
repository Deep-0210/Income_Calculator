import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { PositionedText, PreviewRow, StatementRow } from './Types/StatementImport';
import { prepareStatement } from '../Service/StatementParsers';
import { ThemeContext } from '../Theme';
import StatementImport from './StatementImport';

const bank = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Fixture Bank' };
const starts = [42, 140, 310, 405, 500];
const statementHash = 'a'.repeat(64);
const importId = 'b'.repeat(24);
let activePages: PositionedText[][] = [];

function line(y: number, cells: string[]): PositionedText[] {
    return cells.flatMap((text, index) => text ? [{ text, page: 1, y, x: starts[index], width: text.length * 4.5, height: 10 }] : []);
}

vi.mock('../Service/PdfStatement', async () => {
    const actual = await vi.importActual<typeof import('../Service/PdfStatement')>('../Service/PdfStatement');
    return {
        ...actual,
        readPdfStatement: vi.fn(async () => ({
            extraction: {
                ...prepareStatement(activePages, [612]),
                statementHash,
                pages: [{ page: 1, rotation: 0, status: 'read' as const, source: 'native' as const }],
            },
            session: { close: async () => {} },
        })),
    };
});

beforeEach(() => {
    window.sessionStorage.clear();
    activePages = [[
        ...line(745, ['Currency: INR']),
        ...line(700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(675, ['2026-04-15', 'Opening payout', '', '150.00', '1,150.00']),
        ...line(650, ['2026-04-16', 'Account fee', '10.00', '', '1,140.00']),
        ...line(625, ['2026-04-17', 'Another payout', '', '25.00', '1,165.00']),
    ]];
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

async function upload(statuses?: PreviewRow['status'][] | ((row: StatementRow) => PreviewRow['status'])) {
    const posted = vi.fn<(rows: StatementRow[]) => void>();
    const previewed = vi.fn<(rows: StatementRow[]) => void>();
    const result = {
        importId, bankId: bank._id, bankName: bank.name, statementHash, parserId: 'generic-text-statement', parserVersion: '1',
        currency: 'INR', status: 'completed', createdAt: '2026-12-26T00:00:00.000Z', retryable: false,
        summary: { inserted: 3, submitted: 3, alreadyImported: 0, pending: 0, failed: 0, needsReview: 0, incomeAdded: 175, expensesAdded: 10, netAdded: 165 },
        rows: [],
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
        const pathname = new URL(url, window.location.origin).pathname;
        if (pathname === '/api/v1/banks') return json([bank]);
        if (pathname === ['/api/v1/banks', bank._id, 'mappings'].join('/')) return json([]);
        if (pathname === '/api/v1/transactions/imports/preview') {
            const { rows } = JSON.parse(String(options?.body)) as { rows: StatementRow[] };
            previewed(rows);
            return json({ rows: rows.map((row, index) => ({
                sourceRowId: row.sourceRowId,
                status: typeof statuses === 'function' ? statuses(row) : statuses?.[index] ?? 'ready',
                issues: [], matches: [],
            })) });
        }
        if (pathname === '/api/v1/transactions/imports' && options?.method === 'POST') {
            const { rows, requestId } = JSON.parse(String(options.body)) as { rows: StatementRow[]; requestId: string };
            posted(rows);
            return json({ ...result, requestId }, 201);
        }
        if (pathname === '/api/v1/transactions/imports/' + importId) return json(result);
        return json({ Message: 'Route not found' }, 404);
    }));

    const router = createMemoryRouter([{
        path: '/dashboard/import',
        element: <StatementImport profile={{ name: 'Test User', email: 'test@example.com' }}
            onProfileChange={() => {}} onLogout={() => {}} />,
    }], { initialEntries: ['/dashboard/import'] });
    render(<ThemeContext.Provider value={{ theme: 'dark', toggleTheme: () => {} }}><RouterProvider router={router} /></ThemeContext.Provider>);

    const bankSelect = await screen.findByLabelText('Bank / account');
    await waitFor(() => expect(bankSelect).toBeEnabled());
    fireEvent.change(bankSelect, { target: { value: bank._id } });
    fireEvent.change(document.getElementById('statement-file')!, {
        target: { files: [new File(['%PDF-1.7\n'], 'statement.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Read statement' }));
    return { posted, previewed };
}

test('infers unknown columns and imports the complete automatic preview with one confirmation', async () => {
    const { posted } = await upload(['ready', 'already_imported', 'ready']);
    const button = await screen.findByRole('button', { name: 'Import 2 transactions' });
    const preview = screen.getByRole('table', { name: 'Parsed transactions' });
    expect(within(preview).getByRole('columnheader', { name: 'Debit' })).toBeVisible();
    expect(within(preview).getByRole('columnheader', { name: 'Credit' })).toBeVisible();
    const debit = within(preview).getByRole('row', { name: /Account fee/ });
    const credit = within(preview).getByRole('row', { name: /Opening payout/ });
    expect(within(debit).getAllByRole('cell')[2]).toHaveTextContent('₹10.00');
    expect(within(debit).getByText('Already imported')).toBeVisible();
    expect(within(debit).queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
    expect(within(credit).getAllByRole('cell')[3]).toHaveTextContent('₹150.00');
    expect(within(preview).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Match statement columns')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Credits (2)' }));
    expect(within(preview).queryByText('Account fee')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Debits (1)' }));
    expect(screen.getByRole('button', { name: 'Debits (1)' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(preview).queryByText('Opening payout')).not.toBeInTheDocument();
    expect(within(preview).getByText('Account fee')).toBeVisible();
    expect(posted).not.toHaveBeenCalled();
    fireEvent.click(button);
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
        expect.objectContaining({ amountDate: '2026-04-15', amountType: 'Credit', amount: 150 }),
        expect.objectContaining({ amountDate: '2026-04-17', amountType: 'Credit', amount: 25 }),
    ]));
    expect(posted.mock.calls[0][0]).toHaveLength(2);
});

test('can show every row at once while retaining filters and import totals', async () => {
    let balance = 1_000;
    activePages = [[
        ...line(745, ['Currency: INR']),
        ...line(700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...Array.from({ length: 12 }, (_, index) => {
            const debit = index === 11;
            balance += debit ? -10 : 10;
            return line(674 - index * 18, [
                `2026-04-${15 + index}`, debit ? 'Closing fee' : `Deposit ${index + 1}`, debit ? '10.00' : '', debit ? '' : '10.00', `${balance}.00`,
            ]);
        }).flat(),
    ]];
    const { previewed } = await upload();
    const importButton = await screen.findByRole('button', { name: 'Import 12 transactions' });
    const preview = screen.getByRole('table', { name: 'Parsed transactions' });
    expect(within(preview).queryByText('Closing fee')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Page 2 of 2')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: 'all' } });
    expect(within(preview).getByText('Deposit 1')).toBeVisible();
    expect(within(preview).getByText('Closing fee')).toBeVisible();
    expect(within(preview).getAllByRole('row')).toHaveLength(13);
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Debits (1)' }));
    expect(within(preview).getByText('Closing fee')).toBeVisible();
    expect(within(preview).queryByText('Deposit 11')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(importButton).toBeEnabled();
    expect(previewed).toHaveBeenCalledTimes(1);
});

test('rechecks edits, asks about a balance difference, and imports updated values with the original source ID', async () => {
    const { posted, previewed } = await upload();
    await screen.findByRole('button', { name: 'Import 3 transactions' });
    const original = previewed.mock.calls[0][0].find(row => row.description === 'Account fee')!;
    fireEvent.click(screen.getByRole('button', { name: /Edit Account fee/ }));
    const dialog = screen.getByRole('dialog', { name: 'Edit transaction' });
    expect(within(dialog).queryByLabelText(/Reference/i)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Description'), { target: { value: 'Corrected account fee' } });
    fireEvent.change(within(dialog).getByLabelText('Amount (INR)'), { target: { value: '12.50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save row' }));

    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(2));
    const changed = expect.objectContaining({ sourceRowId: original.sourceRowId, amountType: 'Debit', amount: 12.5, description: 'Corrected account fee' });
    expect(previewed.mock.calls[1][0]).toEqual(expect.arrayContaining([changed]));
    const preview = screen.getByRole('table', { name: 'Parsed transactions' });
    const editedRow = within(preview).getByRole('row', { name: /Corrected account fee/ });
    expect(within(editedRow).getByText('Edited')).toBeVisible();
    const button = await screen.findByRole('button', { name: 'Import 3 transactions' });
    expect(button).toBeDisabled();
    expect(posted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked the difference/ }));
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([changed]));
});

test('blocks import when an edit produces a possible duplicate', async () => {
    const { posted } = await upload(row => row.description === 'Duplicate fee' ? 'possible_duplicate' : 'ready');
    await screen.findByRole('button', { name: 'Import 3 transactions' });
    fireEvent.click(screen.getByRole('button', { name: /Edit Account fee/ }));
    const dialog = screen.getByRole('dialog', { name: 'Edit transaction' });
    fireEvent.change(within(dialog).getByLabelText('Description'), { target: { value: 'Duplicate fee' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save row' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/may already exist/);
    expect(screen.queryByRole('button', { name: 'Import 3 transactions' })).not.toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
});

test('shows an unsupported-format message and stays on upload for ambiguous input', async () => {
    activePages = [[
        ...line(745, ['Currency: INR']),
        ...line(700, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(675, ['03/04/2026', 'Opening payout', '', '150.00', '1,150.00']),
        ...line(650, ['04/05/2026', 'Account fee', '10.00', '', '1,140.00']),
        ...line(625, ['05/06/2026', 'Another payout', '', '25.00', '1,165.00']),
    ]];
    const { posted, previewed } = await upload();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not read this statement format/);
    expect(screen.getByRole('button', { name: 'Read statement' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Match statement columns' })).not.toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
    expect(previewed).not.toHaveBeenCalled();
});

test('does not let part of the statement save if possible duplicates require review', async () => {
    const { posted } = await upload(['ready', 'possible_duplicate', 'ready']);
    expect(await screen.findByRole('alert')).toHaveTextContent(/may already exist/);
    expect(screen.queryByRole('button', { name: /^Import \d transaction/ })).not.toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
});

test('shows incorrect PDF password feedback on the input and clears it when the user retries', async () => {
    const pdf = await import('../Service/PdfStatement');
    vi.mocked(pdf.readPdfStatement)
        .mockRejectedValueOnce(new pdf.StatementPasswordError(false))
        .mockRejectedValueOnce(new pdf.StatementPasswordError(true));
    await upload();
    expect(await screen.findByText(/This statement is password-protected/)).toHaveAttribute('role', 'status');
    const password = screen.getByLabelText('PDF password');
    expect(password).not.toHaveAttribute('aria-invalid');

    fireEvent.change(password, { target: { value: 'incorrect-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read statement' }));
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('Incorrect PDF password.');
    expect(error).toHaveClass('dashboard-field-error');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription(/Incorrect PDF password/);

    fireEvent.change(password, { target: { value: 'new-password' } });
    expect(screen.queryByText(/Incorrect PDF password/)).not.toBeInTheDocument();
    expect(password).not.toHaveAttribute('aria-invalid');
});

test('accepts, dismisses, undoes, and batch-applies smart description suggestions while preserving row identity', async () => {
    activePages = [[
        ...line(745, ['Currency: INR']),
        ...line(700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...line(675, ['2026-04-15', 'UPIAB/718428569066/CR/PATEL AB /HDFC/abhishek.ap291', '', '500.00', '1,500.00']),
        ...line(650, ['2026-04-16', 'ACH DIRECT DEPOSIT - ACME PAYROLL', '', '1,000.00', '2,500.00']),
        ...line(625, ['2026-04-17', 'SEPA DIRECT DEBIT / HETZNER ONLINE GMBH / CLOUD HOSTING', '100.00', '', '2,400.00']),
        ...line(600, ['2026-04-18', 'NEFT/CR/HDFC0001234/ALREADY IMPORTED CO', '', '200.00', '2,600.00']),
        ...line(575, ['2026-04-19', 'Fuel purchase', '50.00', '', '2,550.00']),
    ]];

    const { posted, previewed } = await upload(['ready', 'ready', 'ready', 'already_imported', 'ready']);
    await screen.findByRole('button', { name: 'Import 4 transactions' });
    expect(previewed).toHaveBeenCalledTimes(1);

    const originalRows = previewed.mock.calls[0][0];
    const upiOriginal = originalRows[0];

    // Already-imported rows must not show suggestions; clean description rows have none; remaining 3 do
    const preview = screen.getByRole('table', { name: 'Parsed transactions' });
    const importedRow = within(preview).getByRole('row', { name: /ALREADY IMPORTED CO/ });
    expect(within(importedRow).queryByText(/Suggested:/)).not.toBeInTheDocument();
    const fuelRow = within(preview).getByRole('row', { name: /Fuel purchase/ });
    expect(within(fuelRow).queryByText(/Suggested:/)).not.toBeInTheDocument();

    // 3 pending editable suggestions -> toolbar button counts 3
    expect(screen.getByRole('button', { name: 'Apply all suggestions (3)' })).toBeVisible();

    // Dismiss one suggestion -> count drops to 2
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss suggested description on 2026-04-17' }));
    expect(screen.queryByText(/Paid to Hetzner Online GMBH/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply all suggestions (2)' })).toBeVisible();

    // Accept one suggestion via Use -> updates row, preserves identity, triggers debounced preview re-check, and shows Undo
    fireEvent.click(screen.getByRole('button', { name: /Use suggested description "Received from Abhishek Patel"/ }));
    expect(within(preview).getByText('Received from Abhishek Patel')).toBeVisible();
    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(2));
    expect(previewed.mock.calls[1][0][0]).toEqual({
        ...upiOriginal,
        description: 'Received from Abhishek Patel',
    });

    // Undo restores the original narration and re-triggers preview
    fireEvent.click(screen.getByRole('button', { name: 'Undo suggested description on 2026-04-15' }));
    expect(within(preview).getByText('UPIAB/718428569066/CR/PATEL AB /HDFC/abhishek.ap291')).toBeVisible();
    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(3));
    expect(previewed.mock.calls[2][0][0]).toEqual(upiOriginal);

    // Apply all remaining 2 suggestions cleanly in one batch
    fireEvent.click(screen.getByRole('button', { name: 'Apply all suggestions (2)' }));
    expect(screen.queryByRole('button', { name: /Apply all suggestions/ })).not.toBeInTheDocument();
    expect(within(preview).getByText('Received from Abhishek Patel')).toBeVisible();
    expect(within(preview).getByText('Received from Acme Payroll')).toBeVisible();
    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(4));

    // Confirm import sends accepted suggestions while preserving sourceRowIds and keeping already_imported excluded
    fireEvent.click(screen.getByRole('button', { name: 'Import 4 transactions' }));
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledTimes(1);
    expect(posted.mock.calls[0][0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ sourceRowId: upiOriginal.sourceRowId, description: 'Received from Abhishek Patel', amountDate: '2026-04-15', amount: 500, amountType: 'Credit' }),
        expect.objectContaining({ sourceRowId: originalRows[1].sourceRowId, description: 'Received from Acme Payroll' }),
    ]));
});

test('supports inline Customize/Rename with Enter/Escape, Save & next in Edit dialog, and bulk update of matching rows', async () => {
    activePages = [[
        ...line(745, ['Currency: INR']),
        ...line(700, ['Date', 'Description', 'Debit', 'Credit', 'Balance']),
        ...line(675, ['2026-04-15', 'UPIAR/652227896467/DR/Deep Muk /HDFC/9726500573@yes', '100.00', '', '900.00']),
        ...line(650, ['2026-04-16', 'UPIAR/652206924018/DR/Deep Muk /HDFC/9726500573@yes', '50.00', '', '850.00']),
        ...line(625, ['2026-04-17', 'UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes', '', '200.00', '1,050.00']),
    ]];

    const { posted, previewed } = await upload();
    await screen.findByRole('button', { name: 'Import 3 transactions' });

    // Customize suggestion inline on row 1, opt in to update the matching row 2, and press Enter
    fireEvent.click(screen.getByRole('button', { name: /Customize suggested description "Paid to Deep Muk" on 2026-04-15/ }));
    const inlineInput = screen.getByLabelText('Rename description on 2026-04-15');
    expect(inlineInput).toHaveValue('Paid to Deep Muk');
    fireEvent.keyDown(inlineInput, { key: 'Escape' });
    expect(screen.queryByLabelText('Rename description on 2026-04-15')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Customize suggested description "Paid to Deep Muk" on 2026-04-15/ }));
    const activeInput = screen.getByLabelText('Rename description on 2026-04-15');
    fireEvent.change(activeInput, { target: { value: 'Paid to Deep Mukesh' } });
    fireEvent.click(screen.getByLabelText('Update 1 similar'));
    fireEvent.keyDown(activeInput, { key: 'Enter' });

    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(2));
    const preview = screen.getByRole('table', { name: 'Parsed transactions' });
    expect(within(preview).getAllByText('Paid to Deep Mukesh')).toHaveLength(2);

    // Open Edit modal on row 2, advance straight to row 3 via Save & next, fill suggestion and finish
    const editButtons = screen.getAllByRole('button', { name: /Edit Paid to Deep Mukesh/ });
    fireEvent.click(editButtons[1]);
    const dialog = screen.getByRole('dialog', { name: 'Edit transaction' });
    expect(within(dialog).getByLabelText('Description')).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save & next' }));

    // Dialog transitions directly to row 3 (THAKAR A), showing one-click suggestion fill
    await waitFor(() => {
        expect(within(screen.getByRole('dialog', { name: 'Edit transaction' })).getByLabelText('Description')).toHaveValue(
            'UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes',
        );
    });
    const nextDialog = screen.getByRole('dialog', { name: 'Edit transaction' });
    fireEvent.click(within(nextDialog).getByRole('button', { name: /Fill suggested: "Received from Thakar A"/ }));
    fireEvent.change(within(nextDialog).getByLabelText('Description'), { target: { value: 'Received from Ajay Thakar' } });
    fireEvent.click(within(nextDialog).getByRole('button', { name: 'Save row' }));

    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(3));
    expect(within(preview).getByText('Received from Ajay Thakar')).toBeVisible();

    // Reset changes in Actions restores row 3 cleanly back to the original extracted value
    fireEvent.click(screen.getByRole('button', { name: 'Reset changes on 2026-04-17' }));
    expect(within(preview).getByText('UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes')).toBeVisible();
    await waitFor(() => expect(previewed).toHaveBeenCalledTimes(4));

    // In-review search narrows visible rows quickly without hitting server preview again
    const searchInput = screen.getByLabelText('Search imported transactions');
    fireEvent.change(searchInput, { target: { value: 'THAKAR' } });
    expect(within(preview).queryByText('Paid to Deep Mukesh')).not.toBeInTheDocument();
    expect(within(preview).getByText('UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes')).toBeVisible();
    fireEvent.change(searchInput, { target: { value: 'nonexistent-query' } });
    expect(screen.getByText(/No transactions matching/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(within(preview).getAllByText('Paid to Deep Mukesh')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Import 3 transactions' }));
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledWith([
        expect.objectContaining({ description: 'Paid to Deep Mukesh' }),
        expect.objectContaining({ description: 'Paid to Deep Mukesh' }),
        expect.objectContaining({ description: 'UPIAB/652229926379/CR/THAKAR A /ICIC/8890597347@yes' }),
    ]);
});

test('hides Reference in parsed row edit dialog while preserving extracted bank reference on save', async () => {
    const row6Cols = (y: number, cols: string[]): PositionedText[] => {
        const xs = [29, 99, 179, 361, 439, 515];
        return cols.flatMap((text, idx) => text ? [{ text, page: 1, y, x: xs[idx], width: text.length * 4.5, height: 10 }] : []);
    };
    activePages = [[
        ...row6Cols(745, ['Currency: INR']),
        ...row6Cols(700, ['Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance']),
        ...row6Cols(675, ['2026-04-15', 'V32799657', 'UPIAB/615647927697/CR/PATEL MU /UBIN/mukesh010669-1', '', '10,000.00', '14,654.31']),
        ...row6Cols(650, ['2026-04-16', 'V36500413', 'Service fee', '100.00', '', '14,554.31']),
    ]];

    const { posted } = await upload();
    await screen.findByRole('button', { name: 'Import 2 transactions' });
    fireEvent.click(screen.getByRole('button', { name: /Edit UPIAB\/615647927697/ }));
    const dialog = screen.getByRole('dialog', { name: 'Edit transaction' });
    expect(within(dialog).queryByLabelText(/Reference/i)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Description'), { target: { value: 'Received from Mukesh Patel' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save row' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 transactions' }));
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledWith(expect.arrayContaining([
        expect.objectContaining({ description: 'Received from Mukesh Patel', reference: 'V32799657' }),
    ]));
});
