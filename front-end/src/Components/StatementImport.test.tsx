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

async function upload(statuses?: PreviewRow['status'][]) {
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
            return json({ rows: rows.map(({ sourceRowId }, index) => ({
                sourceRowId, status: statuses?.[index] ?? 'ready', issues: [], matches: [],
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
    expect(within(preview).getByText('Account fee')).toBeVisible();
    expect(within(preview).getByText('Already imported')).toBeVisible();
    expect(within(preview).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Match statement columns')).not.toBeInTheDocument();
    expect(posted).not.toHaveBeenCalled();
    fireEvent.click(button);
    await screen.findByRole('heading', { name: 'Import complete' });
    expect(posted).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
        expect.objectContaining({ amountDate: '2026-04-15', amountType: 'Credit', amount: 150 }),
        expect.objectContaining({ amountDate: '2026-04-17', amountType: 'Credit', amount: 25 }),
    ]));
    expect(posted.mock.calls[0][0]).toHaveLength(2);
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
