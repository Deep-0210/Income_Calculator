import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { PositionedText, SavedBankMapping } from './Types/StatementImport';
import { inspectGenericStatement } from '../Service/StatementParsers/GenericStatementLayout';
import { ThemeContext } from '../Theme';
import StatementImport from './StatementImport';

const starts = [42, 140, 310, 405, 500];
function line(page: number, y: number, cells: string[], offset = 0): PositionedText[] {
    return cells.flatMap((text, index) => (
        text
            ? [{ text, page, y, x: starts[index] + offset, width: text.length * 4.5, height: 10 }]
            : []
    ));
}

let activePages: PositionedText[][] = [];
let activeHash = 'a'.repeat(64);

vi.mock('../Service/PdfStatement', async () => {
    const actual = await vi.importActual<typeof import('../Service/PdfStatement')>('../Service/PdfStatement');
    return {
        ...actual,
        readPdfStatement: vi.fn(async () => {
            const draft = inspectGenericStatement(activePages, [612]);
            return {
                extraction: {
                    statementHash: activeHash,
                    draft,
                    pages: [{ page: 1, rotation: 0, status: 'read' as const, source: 'native' as const }],
                    manualStatement: {
                        detectedCurrency: 'INR',
                        statementHash: activeHash,
                        parserId: 'generic-text-statement' as const,
                        parserVersion: '1' as const,
                        rows: [],
                        issues: [],
                        reconciled: false,
                    },
                },
                session: {
                    close: async () => {},
                    redact: (text: string) => text,
                    tableHeaders: () => [],
                    mapTable: () => draft,
                    retry: async () => { throw new Error('Unused'); },
                    exclude: () => ({ statementHash: activeHash, pages: [] }),
                    render: async () => () => ({ x: 0, y: 0 }),
                },
            };
        }),
    };
});

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
    window.sessionStorage.clear();
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

test('saves, applies across statements, replaces, and deletes reusable bank column mappings in the import flow', async () => {
    const bank = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Generic Bank' };
    let storedMappings: SavedBankMapping[] = [];
    const savedId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    let importCount = 0;

    activePages = [[
        ...line(1, 745, ['Synthetic bank statement']),
        ...line(1, 725, ['Currency: INR']),
        ...line(1, 665, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total']),
        ...line(1, 640, ['02/03/2026', 'Customer receipt', '', '800.00', '1,800.00']),
        ...line(1, 620, ['02/04/2026', 'Account fee', '40.00', '', '1,760.00']),
    ]];

    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        const path = new URL(url, window.location.origin).pathname;
        const method = options?.method ?? 'GET';
        if (path === '/api/v1/banks' && method === 'GET') return json([bank]);
        if (path === `/api/v1/banks/${bank._id}/mappings` && method === 'GET') return json(storedMappings);
        if (path === `/api/v1/banks/${bank._id}/mappings` && method === 'POST') {
            const payload = JSON.parse(String(options?.body));
            const created: SavedBankMapping = {
                _id: savedId,
                bankId: bank._id,
                signature: 'c'.repeat(64),
                createdAt: '2026-12-26T00:00:00.000Z',
                updatedAt: '2026-12-26T00:00:00.000Z',
                ...payload,
            };
            storedMappings = [created];
            return json(created, 201);
        }
        if (path === `/api/v1/banks/${bank._id}/mappings/${savedId}` && method === 'PUT') {
            const payload = JSON.parse(String(options?.body));
            const updated: SavedBankMapping = {
                ...storedMappings[0],
                ...payload,
                updatedAt: '2026-12-26T01:00:00.000Z',
            };
            storedMappings = [updated];
            return json(updated);
        }
        if (path === `/api/v1/banks/${bank._id}/mappings/${savedId}` && method === 'DELETE') {
            storedMappings = [];
            return json({ Message: 'Saved mapping deleted.' });
        }
        if (path === '/api/v1/transactions/imports/preview' && method === 'POST') {
            const body = JSON.parse(String(options?.body));
            return json({
                rows: body.rows.map((row: { sourceRowId: string }) => ({
                    sourceRowId: row.sourceRowId,
                    status: 'ready',
                    selectedByDefault: true,
                    issues: [],
                    matches: [],
                })),
            });
        }
        if (path === '/api/v1/transactions/imports' && method === 'POST') {
            importCount++;
            const body = JSON.parse(String(options?.body));
            const importId = `11111111111111111111111${importCount}`;
            return json({
                importId,
                requestId: body.requestId,
                bankId: bank._id,
                bankName: bank.name,
                statementHash: body.statementHash,
                parserId: body.parserId,
                parserVersion: body.parserVersion,
                currency: 'INR',
                statementFrom: body.statementFrom,
                statementTo: body.statementTo,
                status: 'completed',
                submitted: body.rows.length,
                inserted: body.rows.length,
                alreadyImported: 0,
                pending: 0,
                failed: 0,
                needsReview: 0,
                createdAt: '2026-12-26T00:00:00.000Z',
                Message: 'Import complete.',
                retryable: false,
                summary: {
                    submitted: body.rows.length,
                    inserted: body.rows.length,
                    alreadyImported: 0,
                    pending: 0,
                    failed: 0,
                    needsReview: 0,
                    incomeAdded: 800,
                    expensesAdded: 40,
                    netAdded: 760,
                    from: '2026-02-03',
                    to: '2026-02-04',
                },
                rows: body.rows.map((row: { sourceRowId: string }) => ({
                    sourceRowId: row.sourceRowId,
                    status: 'inserted',
                })),
            }, 201);
        }
        if (path.startsWith('/api/v1/transactions/imports/11111111111111111111111') && method === 'GET') {
            return json({
                importId: path.split('/').pop(),
                requestId: crypto.randomUUID(),
                bankId: bank._id,
                bankName: bank.name,
                statementHash: activeHash,
                parserId: 'generic-text-statement',
                parserVersion: '1',
                currency: 'INR',
                status: 'completed',
                submitted: 2,
                inserted: 2,
                alreadyImported: 0,
                pending: 0,
                failed: 0,
                needsReview: 0,
                createdAt: '2026-12-26T00:00:00.000Z',
                Message: 'Import complete.',
                retryable: false,
                summary: {
                    submitted: 2,
                    inserted: 2,
                    alreadyImported: 0,
                    pending: 0,
                    failed: 0,
                    needsReview: 0,
                    incomeAdded: 800,
                    expensesAdded: 40,
                    netAdded: 760,
                    from: '2026-02-03',
                    to: '2026-02-04',
                },
                rows: [],
            });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const router = createMemoryRouter([
        {
            path: '/dashboard/import',
            element: (
                <StatementImport
                    profile={{ name: 'Test User', email: 'test@example.com' }}
                    onProfileChange={() => {}}
                    onLogout={() => {}}
                />
            ),
        },
    ], { initialEntries: ['/dashboard/import'] });

    render(
        <ThemeContext.Provider value={{ theme: 'dark', toggleTheme: () => {} }}>
            <RouterProvider router={router} />
        </ThemeContext.Provider>,
    );

    const bankSelect = await screen.findByLabelText('Bank / account');
    await waitFor(() => expect(bankSelect).toBeEnabled());
    fireEvent.change(bankSelect, { target: { value: bank._id } });

    const fileInput = document.getElementById('statement-file') as HTMLInputElement;
    const pdfFile = new File(['%PDF-1.7\n'], 'statement-1.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read statement' }));

    await screen.findByRole('heading', { name: 'Match statement columns' });
    fireEvent.change(screen.getByLabelText('Transaction date'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Numeric date order'), { target: { value: 'month-first' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Debit amount'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Credit amount'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Running balance'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review mapped transactions' }));

    await screen.findByText('Customer receipt');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import 2 transactions' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 transactions' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm bank statement import' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm import' }));

    await screen.findByRole('heading', { name: 'Import complete' });
    const saveButton = await screen.findByRole('button', { name: 'Save mapping for this bank' });
    fireEvent.click(saveButton);
    await screen.findByText('Saved column mapping for this bank.');

    const mappingPostCall = fetchMock.mock.calls.find(
        ([url, options]) => String(url).includes(`/api/v1/banks/${bank._id}/mappings`) && options?.method === 'POST',
    );
    expect(mappingPostCall).toBeTruthy();
    const sentPayload = JSON.parse(String(mappingPostCall?.[1]?.body));
    expect(sentPayload.columns).toHaveLength(5);
    expect(JSON.stringify(sentPayload)).not.toMatch(/Booked|Transfer Text|Movement|Returned/);

    // Second statement with slight horizontal shift (+14pt) automatically applies the saved mapping.
    fireEvent.click(screen.getByRole('button', { name: 'Import another statement' }));
    await screen.findByRole('heading', { name: 'Upload a statement' });
    await screen.findByText('Saved column mappings (1)');

    activeHash = 'd'.repeat(64);
    activePages = [[
        ...line(1, 745, ['Synthetic bank statement'], 14),
        ...line(1, 725, ['Currency: INR'], 14),
        ...line(1, 665, ['Booked', 'Transfer Text', 'Movement', 'Returned', 'Total'], 14),
        ...line(1, 640, ['03/05/2026', 'March invoice', '', '500.00', '2,260.00'], 14),
        ...line(1, 620, ['03/06/2026', 'Wire fee', '25.00', '', '2,235.00'], 14),
    ]];
    const secondFileInput = document.getElementById('statement-file') as HTMLInputElement;
    fireEvent.change(secondFileInput, {
        target: { files: [new File(['%PDF-1.7\n'], 'statement-2.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Read statement' }));

    await screen.findByText(/Saved mapping applied for Generic Bank/);
    expect(screen.getByText('March invoice')).toBeInTheDocument();

    // User can adjust columns and replace the saved mapping after completion.
    fireEvent.click(screen.getByRole('button', { name: 'Adjust columns' }));
    await screen.findByRole('heading', { name: 'Match statement columns' });
    fireEvent.click(screen.getByRole('button', { name: 'Review mapped transactions' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import 2 transactions' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 transactions' }));
    const dialog2 = await screen.findByRole('dialog', { name: 'Confirm bank statement import' });
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Confirm import' }));

    await screen.findByRole('heading', { name: 'Import complete' });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace saved mapping' }));
    await screen.findByText('Updated saved column mapping for this bank.');
    expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/banks/${bank._id}/mappings/${savedId}`),
        expect.objectContaining({ method: 'PUT' }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete saved mapping' }));
    await screen.findByText('Removed saved column mapping for this bank.');
    expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/banks/${bank._id}/mappings/${savedId}`),
        expect.objectContaining({ method: 'DELETE' }),
    );
});
