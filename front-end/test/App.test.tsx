import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App';

const emptyAmounts = { DebitData: [], CreditData: [], UserAllDAta: [], length: 0, userTotalDebit: [], userTotalCredit: [] };

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
    window.history.replaceState({}, '', '/');
    window.sessionStorage.clear();
    const storage = new Map<string, string>([['token', 'legacy-token']]);
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
    });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('skips server session checks on public login and checks session only on protected routes', async () => {
    const fetchMock = vi.fn(async () => json({ Message: 'Unauthorized Access' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    const publicRender = render(<App />);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    publicRender.unmount();

    window.history.replaceState({}, '', '/dashboard');
    render(<App />);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/session'), expect.objectContaining({ method: 'GET', credentials: 'include' }));
});

test('recovers a password from sign-in, keeps the reset request on reload, and returns to sign-in', async () => {
    const resetToken = 'b'.repeat(64);
    const email = 'recovery@example.com';
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/auth/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/auth/password-resets')) return json({ Message: 'If an account uses this email address, a reset code will be sent.', resetToken }, 202);
        if (url.endsWith('/auth/password-resets/confirm')) {
            return JSON.parse(String(options?.body)).otp === '012345'
                ? json({ Message: 'Password updated.' })
                : json({ Message: 'This reset code is invalid.' }, 400);
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const original = render(<App />);
    await screen.findByRole('link', { name: 'Forgot password?' });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'RECOVERY@example.com' } });
    fireEvent.click(screen.getByRole('link', { name: 'Forgot password?' }));
    expect(window.location.pathname).toBe('/forgot-password');
    expect(screen.getByLabelText('Email address')).toHaveValue('RECOVERY@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Send reset code' }));
    await screen.findByRole('heading', { name: 'Reset your password' });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/auth/password-resets'),
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ email }) }));
    original.unmount();
    render(<App />);
    const codeField = await screen.findByLabelText('Reset code');
    expect(screen.getByRole('button', { name: /Resend code in/ })).toBeDisabled();
    expect(codeField).toHaveValue('');
    fireEvent.change(codeField, { target: { value: '111111' } });
    fireEvent.change(screen.getByLabelText('New password', { exact: true }), { target: { value: 'J4!ta8Wq' } });
    const requirements = screen.getByRole('list', { name: 'Password requirements' });
    expect(within(requirements).getByText('One special character').closest('li')).toHaveAttribute('data-met', 'true');
    fireEvent.change(screen.getByLabelText('Confirm new password', { exact: true }), { target: { value: 'mismatch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByText('Passwords must match');
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/confirm'))).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Confirm new password', { exact: true }), { target: { value: 'J4!ta8Wq' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByText('This reset code is invalid.');
    fireEvent.change(codeField, { target: { value: '012 345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByRole('heading', { name: 'Password updated' });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/auth/password-resets/confirm'),
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ email, resetToken, otp: '012345', password: 'J4!ta8Wq' }) }));
    expect(window.sessionStorage.getItem('income-calculator-pending-password-reset')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Back to sign in' }));
    await screen.findByRole('button', { name: 'Sign in' });
    expect(window.location.pathname).toBe('/');
});

test('defaults to dark mode even with a light system appearance and saves the selected theme', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ Message: 'Unauthorized Access' }, 401)));
    const media = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
    const first = render(<App />);
    const lightMode = await screen.findByRole('button', { name: 'Switch to light mode' });
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(lightMode);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(window.localStorage.getItem('income-calculator-theme')).toBe('light');

    fireEvent.click(screen.getByRole('link', { name: 'Create an account' }));
    await screen.findByRole('heading', { name: 'Create your account' });
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    first.unmount();
    render(<App />);
    await screen.findByRole('button', { name: 'Switch to dark mode' });
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
});

test('logs in using the cookie-backed API and displays a protected dashboard', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session')) {
            if (options?.method === 'GET') return json({ Message: 'Unauthorized Access' }, 401);
            if (options?.method === 'POST') return json({ Message: 'Success', user: { name: 'Test User', email: 'user@example.com' } });
            if (options?.method === 'DELETE') return json({ Message: 'Success' });
        }
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Sign in' });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'USER@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'legacy-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('button', { name: 'Sign out' });
    expect(screen.getByText('Welcome, Test User')).toBeInTheDocument();
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
    await screen.findByText('No records for this month.');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/session'), expect.objectContaining({ method: 'POST', credentials: 'include', body: JSON.stringify({ email: 'user@example.com', password: 'legacy-password' }) }));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/transactions?page=1&limit=10&month='), expect.objectContaining({ method: 'GET' }));
    expect(window.location.pathname).toBe('/dashboard');
    expect(window.localStorage.getItem('token')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('button', { name: 'Sign in' });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/session'), expect.objectContaining({ method: 'DELETE' }));
});

test('uses the transaction collection and item routes when creating, editing and deleting records', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const id = '0123456789abcdef01234567';
    const sbi = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'SBI' };
    const hdfc = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'HDFC' };
    const entry = { _id: id, amount: 25, amountType: 'Debit', bankId: sbi._id, bankName: sbi.name, description: 'Sample expense', date: '2026-01-15' };
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path === '/api/v1/auth/session' && options?.method === 'GET') return json({ name: 'Test User', email: 'user@example.com' });
        if (path === '/api/v1/banks') {
            if (options?.method === 'GET') return json([sbi]);
            if (options?.method === 'POST') {
                if (JSON.parse(String(options.body)).name.toLowerCase() === 'sbi') return json({ Message: 'A bank with this name already exists.' }, 409);
                return json(hdfc, 201);
            }
        }
        if (path === '/api/v1/transactions') {
            if (options?.method === 'GET') return json({ ...emptyAmounts, UserAllDAta: [entry], length: 1 });
            if (options?.method === 'POST') return json({ Message: 'Created' }, 201);
        }
        if (path === `/api/v1/transactions/${id}` && ['PUT', 'DELETE'].includes(options?.method ?? '')) {
            return json({ Message: 'Success' });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    const descriptionCell = await screen.findByRole('cell', { name: 'Sample expense' });
    expect(descriptionCell).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Description' })).toBeVisible();
    expect(screen.getByRole('cell', { name: 'SBI' })).toBeInTheDocument();
    const bankSelect = screen.getByLabelText('Bank / account', { exact: false });
    expect(bankSelect.tagName).toBe('SELECT');
    await waitFor(() => expect(bankSelect).toBeEnabled());
    expect(bankSelect).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    expect(await screen.findByText('Amount is required')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Manage banks' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Manage banks' }));
    fireEvent.change(screen.getByLabelText('Bank name'), { target: { value: 'sbi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save bank' }));
    expect(await screen.findByText('A bank with this name already exists.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save bank' })).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Bank name'), { target: { value: 'HDFC' } });
    expect(screen.queryByText('A bank with this name already exists.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save bank' }));
    await waitFor(() => expect(bankSelect).toHaveValue(hdfc._id));
    const amountInput = screen.getByLabelText('Amount', { exact: true });
    fireEvent.change(amountInput, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Income' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-01-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    expect(await screen.findByText('Enter at least 0.01')).toBeInTheDocument();
    expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/transactions$/), expect.objectContaining({ method: 'POST' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add transaction' })).toBeEnabled());
    fireEvent.change(amountInput, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/transactions$/), expect.objectContaining({ method: 'POST', body: JSON.stringify({ amount: 100, amountType: 'Credit', bankId: hdfc._id, description: '', amountDate: '2026-01-15' }) })));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(bankSelect).toHaveValue(sbi._id);
    expect(amountInput).toHaveFocus();
    fireEvent.change(amountInput, { target: { value: '30' } });
    fireEvent.submit(amountInput.closest('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'PUT', body: JSON.stringify({ amount: 30, amountType: 'Debit', bankId: sbi._id, description: 'Sample expense', amountDate: '2026-01-15' }) })));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add transaction' })).toBeEnabled());
    expect(screen.getByLabelText('Amount', { exact: true })).toHaveValue('');
    expect(screen.getByRole('radio', { name: 'Expense' })).not.toBeChecked();
    expect(bankSelect).toHaveValue('');
    expect(screen.getByRole('heading', { name: 'New transaction' })).toHaveFocus();
    screen.getByRole('button', { name: 'Manage banks' }).focus();
    expect(amountInput).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByText('Amount is required')).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete transaction?' });
    expect(within(dialog).getByText('Sample expense')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'DELETE' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('Sample expense')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'DELETE' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete transaction' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'DELETE' })));
});

test('applies bank, type, search and custom date filters to the transaction API and resets the period', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const bank = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'SBI' };
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ name: 'Test User', email: 'user@example.com' });
        if (url.endsWith('/api/v1/banks')) return json([bank]);
        if (url.includes('/api/v1/transactions?')) return json({ ...emptyAmounts, totalCount: 0 });
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const firstRender = render(<App />);
    await screen.findByText('No records for this month.');
    // Period, month, and year dropdowns were replaced by quick period controls + Custom date range picker
    expect(screen.queryByLabelText('Period')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Month')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Year')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    const rangeDialog = await screen.findByRole('dialog', { name: 'Custom date range' });
    fireEvent.change(within(rangeDialog).getByLabelText('From date'), { target: { value: '2026-01-31' } });
    fireEvent.change(within(rangeDialog).getByLabelText('To date'), { target: { value: '2026-01-01' } });
    fireEvent.click(within(rangeDialog).getByRole('button', { name: 'Apply range' }));
    expect(within(rangeDialog).getByText('Choose a valid start and end date.')).toBeInTheDocument();

    fireEvent.change(within(rangeDialog).getByLabelText('From date'), { target: { value: '2026-01-01' } });
    fireEvent.change(within(rangeDialog).getByLabelText('To date'), { target: { value: '2026-01-31' } });
    fireEvent.click(within(rangeDialog).getByRole('button', { name: 'Apply range' }));
    expect(screen.queryByRole('dialog', { name: 'Custom date range' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');

    const bankFilter = screen.getByLabelText('Bank', { exact: true });
    await waitFor(() => expect(bankFilter).toHaveTextContent('SBI'));
    expect(within(bankFilter).getAllByRole('option').map(option => option.textContent)).toEqual(['All banks', 'SBI']);
    fireEvent.change(bankFilter, { target: { value: bank._id } });
    fireEvent.change(screen.getByLabelText('Type', { exact: true }), { target: { value: 'Debit' } });
    fireEvent.change(screen.getByLabelText('Search description'), { target: { value: 'Groceries' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByText('No transactions match these filters.');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions?page=1&limit=10&from=2026-01-01&to=2026-01-31&bankId=${bank._id}&amountType=Debit&search=Groceries`), expect.objectContaining({ method: 'GET' }));
    expect(window.location.search).toBe(`?from=2026-01-01&to=2026-01-31&bankId=${bank._id}&amountType=Debit&search=Groceries`);

    // Simulate a full page reload and verify the same filters are restored from the URL.
    firstRender.unmount();
    render(<App />);
    await screen.findByText('No transactions match these filters.');
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
    const reloadedBankFilter = screen.getByLabelText('Bank', { exact: true });
    await waitFor(() => expect(reloadedBankFilter).toHaveValue(bank._id));
    expect(screen.getByLabelText('Type', { exact: true })).toHaveValue('Debit');
    expect(screen.getByLabelText('Search description')).toHaveValue('Groceries');

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await screen.findByText('No records for this month.');
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
    expect(reloadedBankFilter).toHaveValue('');
    expect(window.location.search).toBe('');

    // Empty state shortcuts let users jump straight to all dates or clear active filters
    fireEvent.click(screen.getByRole('button', { name: 'Show all dates' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true'));
    expect(window.location.search).toBe('?period=all');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await screen.findByText('No records for this month.');
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.location.search).toBe('');
});

test('allows an existing user to add a missing name and updates the displayed profile', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ name: '', email: 'legacy@example.com' });
        if (url.endsWith('/api/v1/users/me') && options?.method === 'PUT') return json({ name: 'Existing User', email: 'legacy@example.com' });
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit profile' }));
    expect(screen.getByLabelText('Email address')).toHaveValue('legacy@example.com');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Existing User' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Welcome, Existing User');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/users/me'), expect.objectContaining({ method: 'PUT', body: JSON.stringify({ name: 'Existing User' }) }));
});

test('requires password and both email codes before changing the displayed login email', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const original = { name: 'Test User', email: 'current@example.com' };
    const updated = { name: 'Updated User', email: 'new@example.com' };
    const changeToken = 'b'.repeat(64);
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session')) return json(original);
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        if (url.endsWith('/api/v1/users/me/email-change')) return json({ changeToken });
        if (url.endsWith('/api/v1/users/me/email-change/verify')) {
            const body = JSON.parse(String(options?.body));
            return body.currentCode === '012345' && body.newCode === '654321' ? json(updated) : json({ Message: 'Invalid or expired verification codes.' }, 400);
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit profile' }));
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: updated.name } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: updated.email } });
    const send = screen.getByRole('button', { name: 'Send verification codes' });
    fireEvent.click(send);
    expect(await screen.findByText('Enter your current password')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/users/me/email-change'), expect.anything());
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'current-password' } });
    const confirmEmail = screen.getByLabelText('Confirm new email address');
    fireEvent.change(confirmEmail, { target: { value: 'typo@example.com' } });
    fireEvent.click(send);
    expect(await screen.findByText('Re-enter the same new email address')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/users/me/email-change'), expect.anything());
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.change(confirmEmail, { target: { value: updated.email.toUpperCase() } });
    fireEvent.click(send);
    const currentCode = await screen.findByLabelText('Current email code');
    const newCode = screen.getByLabelText('New email code');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/users/me/email-change'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: updated.name, email: updated.email, confirmEmail: updated.email, password: 'current-password' }) }));
    expect(screen.getByRole('button', { name: 'Edit profile' })).toHaveTextContent(original.email);
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
    fireEvent.change(currentCode, { target: { value: '012 345' } });
    fireEvent.change(newCode, { target: { value: '111111' } });
    const verify = screen.getByRole('button', { name: 'Verify and update email' });
    fireEvent.click(verify);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or expired verification codes.');
    await waitFor(() => expect(verify).toBeEnabled());
    fireEvent.change(newCode, { target: { value: '654321' } });
    fireEvent.click(verify);
    await screen.findByText('Welcome, Updated User');
    expect(screen.getByRole('button', { name: 'Edit profile' })).toHaveTextContent(updated.email);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/users/me/email-change/verify'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ changeToken, currentCode: '012345', newCode: '654321' }) }));
});

test('shows a 409 unavailable-email error inline next to the email field and stays on the request step', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const original = { name: 'Test User', email: 'current@example.com' };
    const unavailableMsg = 'This email address is unavailable.';
    const changeToken = 'c'.repeat(64);
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session')) return json(original);
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        if (url.endsWith('/api/v1/users/me/email-change')) {
            const body = JSON.parse(String(options?.body));
            return body.email === 'taken@example.com'
                ? json({ Message: unavailableMsg }, 409)
                : json({ changeToken });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit profile' }));
    const emailInput = screen.getByLabelText('Email address');
    fireEvent.change(emailInput, { target: { value: 'TAKEN@example.com' } });
    fireEvent.change(screen.getByLabelText('Confirm new email address'), { target: { value: 'taken@example.com' } });
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'current-password' } });

    const sendButton = screen.getByRole('button', { name: 'Send verification codes' });
    fireEvent.click(sendButton);

    const inlineError = await screen.findByText(unavailableMsg);
    expect(inlineError).toHaveAttribute('id', 'profile-email-error');
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(emailInput).toHaveAttribute('aria-describedby', 'profile-email-error');
    expect(screen.queryByLabelText('Current email code')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your profile' })).toBeInTheDocument();

    // Editing the email clears the inline server error and lets an available address proceed
    fireEvent.change(emailInput, { target: { value: 'available@example.com' } });
    expect(screen.queryByText(unavailableMsg)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Confirm new email address'), { target: { value: 'available@example.com' } });
    await waitFor(() => expect(sendButton).toBeEnabled());
    fireEvent.click(sendButton);
    expect(await screen.findByLabelText('Current email code')).toBeInTheDocument();
});

test('shows accessible field errors, toggles password visibility and displays rejected sign-ins in the form', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session') && options?.method === 'GET') return json({ Message: 'Unauthorized Access' }, 401);
        return json({ Message: 'Invalid email or password' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    const submit = await screen.findByRole('button', { name: 'Sign in' });
    const email = screen.getByLabelText('Email address');
    const password = screen.getByLabelText('Password');
    fireEvent.click(submit);
    await screen.findByText('Email is required');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription('Password is required');
    await waitFor(() => expect(email).toHaveFocus());
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: 'user@example.com' } });
    fireEvent.change(password, { target: { value: 'legacy-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.change(password, { target: { value: 'corrected-password' } });
    expect(screen.queryByText('Invalid email or password')).not.toBeInTheDocument();
});

test('registration sends the password only once and verifies the code using its challenge token', async () => {
    window.history.replaceState({}, '', '/sign-up');
    const registrationToken = 'a'.repeat(64);
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/api/v1/auth/registrations')) return json({ Message: 'Code requested', registrationToken });
        if (url.endsWith('/api/v1/auth/registrations/verify')) {
            if (JSON.parse(String(options?.body)).otp !== '012345') return json({ Message: 'Invalid or expired registration code.' }, 400);
            return json({ Message: 'Success', user: { name: 'New User', email: 'ledger42@example.com' } }, 201);
        }
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Send verification code' });
    const checklist = screen.getByRole('list', { name: 'Password requirements' });
    const requirements = within(checklist).getAllByRole('listitem');
    expect(requirements).toHaveLength(7);
    for (const requirement of requirements) expect(requirement).toHaveAttribute('data-met', 'false');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'New User' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ledger42@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'A' } });
    expect(within(checklist).getByText('One uppercase letter').closest('li')).toHaveAttribute('data-met', 'true');
    expect(within(checklist).getByText('At least 8 characters').closest('li')).toHaveAttribute('data-met', 'false');
    expect(within(checklist).getByText('One lowercase letter').closest('li')).toHaveAttribute('data-met', 'false');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Maple!42' } });
    for (const requirement of requirements) expect(requirement).toHaveAttribute('data-met', 'true');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Maple User' } });
    expect(within(checklist).getByText('No name or email username').closest('li')).toHaveAttribute('data-met', 'false');
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'New User' } });
    expect(within(checklist).getByText('No name or email username').closest('li')).toHaveAttribute('data-met', 'true');
    for (const [password, message] of [
        ['A1!bcde', 'Use at least 8 characters'],
        ['ab1!cdef', 'Include an uppercase letter'],
        ['AB1!CDEF', 'Include a lowercase letter'],
        ['Ab!cdefg', 'Include a number'],
        ['Ab1cdefg', 'Include a special character'],
        ['Ne.w!123', 'Avoid your name or email username'],
        ['LEDger!1', 'Avoid your name or email username'],
        ['Ab1!' + 'é'.repeat(35), 'Password must be at most 72 UTF-8 bytes'],
    ]) {
        fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
        fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message));
    }
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations'), expect.anything());
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'M7!k2Zq@' } });
    for (const requirement of requirements) expect(requirement).toHaveAttribute('data-met', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
    const otp = await screen.findByLabelText('Registration code');
    expect(window.location.pathname).toBe('/verify-email');
    expect(JSON.parse(window.sessionStorage.getItem('income-calculator-pending-registration')!)).toMatchObject({ email: 'ledger42@example.com', registrationToken });
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'ledger42@example.com', password: 'M7!k2Zq@', name: 'New User' }) }));
    expect(screen.getByRole('heading', { name: 'Verify your email' })).toBeInTheDocument();
    expect(screen.getByText('ledger42@example.com')).toBeInTheDocument();
    const verify = screen.getByRole('button', { name: 'Verify email' });
    fireEvent.change(otp, { target: { value: '12a' } });
    expect(otp).toHaveValue('12');
    fireEvent.click(verify);
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a six-digit code');
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations/verify'), expect.anything());
    fireEvent.change(otp, { target: { value: '999999' } });
    fireEvent.click(verify);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Invalid or expired registration code.'));
    await waitFor(() => expect(verify).toBeEnabled());
    fireEvent.change(otp, { target: { value: '012 345' } });
    expect(otp).toHaveValue('012345');
    expect(screen.queryByText('Invalid or expired registration code.')).not.toBeInTheDocument();
    fireEvent.click(verify);
    await screen.findByRole('button', { name: 'Sign out' });
    expect(screen.getByText('Welcome, New User')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations/verify'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'ledger42@example.com', registrationToken, otp: '012345' }) })));
    expect(window.location.pathname).toBe('/dashboard');
    expect(window.sessionStorage.getItem('income-calculator-pending-registration')).toBeNull();
});

test('lists, renames and deletes banks inside the Manage banks popup', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const sbi = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'SBI' };
    const hdfc = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'HDFC' };
    let currentBanks = [hdfc, sbi];
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path === '/api/v1/auth/session') return json({ name: 'Test User', email: 'user@example.com' });
        if (path === '/api/v1/banks' && options?.method === 'GET') return json(currentBanks);
        if (path === `/api/v1/banks/${sbi._id}` && options?.method === 'PUT') {
            const updated = { _id: sbi._id, name: JSON.parse(String(options.body)).name };
            currentBanks = currentBanks.map(bank => (bank._id === sbi._id ? updated : bank));
            return json(updated);
        }
        if (path === `/api/v1/banks/${hdfc._id}` && options?.method === 'DELETE') {
            currentBanks = currentBanks.filter(bank => bank._id !== hdfc._id);
            return json({ Message: 'Bank deleted.' });
        }
        if (path === '/api/v1/transactions') return json(emptyAmounts);
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    const bankSelect = await screen.findByLabelText('Bank / account', { exact: false });
    await waitFor(() => expect(bankSelect).toBeEnabled());
    fireEvent.change(bankSelect, { target: { value: hdfc._id } });
    fireEvent.click(screen.getByRole('button', { name: 'Manage banks' }));

    const dialog = await screen.findByRole('dialog', { name: 'Manage banks' });
    expect(within(dialog).getByText('Saved banks (2)')).toBeInTheDocument();
    expect(within(dialog).getByText('SBI')).toBeInTheDocument();
    expect(within(dialog).getByText('HDFC')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit SBI' }));
    fireEvent.change(within(dialog).getByLabelText('Edit bank name'), { target: { value: 'SBI Savings' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(dialog).findByText('SBI Savings');
    expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/banks/${sbi._id}`),
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ name: 'SBI Savings' }) }),
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete HDFC' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm delete HDFC' }));
    await waitFor(() => expect(within(dialog).queryByText('Saved banks (1)')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/api/v1/banks/${hdfc._id}`),
        expect.objectContaining({ method: 'DELETE' }),
    );
    expect(bankSelect).toHaveValue('');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[1]);
    expect(screen.queryByRole('dialog', { name: 'Manage banks' })).not.toBeInTheDocument();
});

test('displays account-wide Total earned, Total spent and signed Total conclusion boxes independently of active filters', async () => {
    window.history.replaceState({}, '', '/dashboard');
    let responseTotals = { overallTotalCredit: 15000, overallTotalDebit: 4250.75 };
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ name: 'Test User', email: 'user@example.com' });
        if (url.endsWith('/api/v1/banks')) return json([]);
        if (url.includes('/api/v1/transactions?')) {
            return json({
                ...emptyAmounts,
                DebitData: [{ totalDebitAmount: 0 }],
                CreditData: [{ totalCreditAmount: 0 }],
                userTotalDebit: [{ totalDebitAmount: 0 }],
                userTotalCredit: [{ totalCreditAmount: 0 }],
                ...responseTotals,
            });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const firstRender = render(<App />);
    const summaryGroup = await screen.findByRole('group', { name: 'Financial summary' });
    expect(within(summaryGroup).queryByText(/All-time/i)).not.toBeInTheDocument();
    const lifetimeGroup = await screen.findByRole('group', { name: 'Account lifetime totals' });
    expect(within(lifetimeGroup).getByText('Total earned')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('15,000.00')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('Total spent')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('4,250.75')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('Total conclusion')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('+10,749.25')).toBeInTheDocument();
    firstRender.unmount();

    responseTotals = { overallTotalCredit: 1000, overallTotalDebit: 1500.5 };
    render(<App />);
    const negativeGroup = await screen.findByRole('group', { name: 'Account lifetime totals' });
    expect(within(negativeGroup).getByText('−500.50')).toBeInTheDocument();
});

test('restores pending email verification after a reload and resends without asking for the password again', async () => {
    const registrationToken = 'd'.repeat(64);
    const email = 'pending@example.com';
    window.history.replaceState({}, '', '/verify-email');
    window.sessionStorage.setItem('income-calculator-pending-registration', JSON.stringify({ email, registrationToken, requestedAt: Date.now() - 61_000 }));
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/api/v1/auth/registrations/resend')) return json({ Message: 'Code requested' });
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('heading', { name: 'Verify your email' });
    expect(screen.getByText(email)).toBeInTheDocument();
    fireEvent.blur(screen.getByLabelText('Registration code'));
    expect(screen.queryByText('Code is required')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    await screen.findByText('If your registration is eligible, a new code has been sent. Check your inbox.');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations/resend'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ email, registrationToken }) }));
    expect(screen.getByRole('button', { name: /Resend code in/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('link', { name: 'Change email or restart signup' }));
    await screen.findByRole('heading', { name: 'Create your account' });
    expect(window.sessionStorage.getItem('income-calculator-pending-registration')).toBeNull();
});

test('groups multi-currency balances separately and locks transaction currency to the chosen bank', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const inrBank = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'HDFC', currency: 'INR' };
    const usdBank = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'US Checking', currency: 'USD' };
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path === '/api/v1/auth/session') return json({ name: 'Test User', email: 'user@example.com' });
        if (path === '/api/v1/banks' && options?.method === 'GET') return json([inrBank, usdBank]);
        if (path === '/api/v1/transactions' && options?.method === 'POST') return json({ Message: 'Created' }, 201);
        if (path === '/api/v1/transactions' && options?.method === 'GET') {
            return json({
                ...emptyAmounts,
                totalCount: 2,
                UserAllDAta: [
                    { _id: '111111111111111111111111', amount: 10000, currency: 'INR', amountMinor: '1000000', amountType: 'Credit', bankId: inrBank._id, bankName: 'HDFC', date: '2026-02-01', description: 'INR Retainer' },
                    { _id: '222222222222222222222222', amount: 150, currency: 'USD', amountMinor: '15000', amountType: 'Credit', bankId: usdBank._id, bankName: 'US Checking', date: '2026-02-02', description: 'USD Payout' },
                ],
                currencySummaries: [
                    { currency: 'INR', periodCreditMinor: '1000000', periodDebitMinor: '0', periodNetMinor: '1000000', filteredTotalCreditMinor: '1000000', filteredTotalDebitMinor: '0', filteredNetMinor: '1000000', periodCredit: 10000, periodDebit: 0, periodNet: 10000, credit: 10000, debit: 0, net: 10000 },
                    { currency: 'USD', periodCreditMinor: '15000', periodDebitMinor: '0', periodNetMinor: '15000', filteredTotalCreditMinor: '15000', filteredTotalDebitMinor: '0', filteredNetMinor: '15000', periodCredit: 150, periodDebit: 0, periodNet: 150, credit: 150, debit: 0, net: 150 },
                ],
                overallCurrencyTotals: [
                    { currency: 'INR', creditMinor: '1000000', debitMinor: '0', netMinor: '1000000', credit: 10000, debit: 0, net: 10000 },
                    { currency: 'USD', creditMinor: '15000', debitMinor: '0', netMinor: '15000', credit: 150, debit: 0, net: 150 },
                ],
            });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    const lifetimeGroup = await screen.findByRole('group', { name: 'Account lifetime totals' });
    expect(within(lifetimeGroup).getByText('Total conclusion (INR)')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('+₹10,000.00 INR')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('Total conclusion (USD)')).toBeInTheDocument();
    expect(within(lifetimeGroup).getByText('+$150.00 USD')).toBeInTheDocument();

    const entryForm = screen.getByRole('button', { name: 'Add transaction' }).closest('form')!;
    const bankSelect = screen.getByLabelText('Bank / account', { exact: false });
    await waitFor(() => expect(bankSelect).toBeEnabled());
    fireEvent.change(bankSelect, { target: { value: usdBank._id } });
    const currencySelect = within(entryForm).getByLabelText('Currency', { exact: false });
    expect(currencySelect).toBeDisabled();
    expect(currencySelect).toHaveValue('USD');

    fireEvent.click(screen.getByRole('radio', { name: 'Income' }));
    fireEvent.change(screen.getByLabelText('Amount', { exact: true }), { target: { value: '45.25' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-02-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/transactions$/),
        expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
                amount: 45.25,
                currency: 'USD',
                amountMinor: '4525',
                amountType: 'Credit',
                bankId: usdBank._id,
                description: '',
                amountDate: '2026-02-05',
            }),
        }),
    ));
});

test('supports one-click quick period pills, quick type tabs, active filter chips, top Manage banks trigger, and quick entry helpers', async () => {
    window.history.replaceState({}, '', '/dashboard');
    const hdfc = { _id: '111111111111111111111111', name: 'HDFC' };
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ name: 'Test User', email: 'user@example.com' });
        if (url.endsWith('/api/v1/banks')) return json([hdfc]);
        if (url.includes('/api/v1/transactions?')) {
            return json({
                ...emptyAmounts,
                totalCount: 1,
                CreditData: [{ totalCreditAmount: 5000 }],
                UserAllDAta: [
                    { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', amount: 5000, amountType: 'Credit', bankId: hdfc._id, bankName: 'HDFC', date: '2026-02-01', description: 'Salary' },
                ],
            });
        }
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    // Primary navigation indicates current page
    const primaryNav = await screen.findByRole('navigation', { name: 'Primary' });
    expect(within(primaryNav).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(within(primaryNav).getByRole('link', { name: 'Import statement' })).not.toHaveAttribute('aria-current');

    // Quick period pills (Today, This week, Last week, Past 6 months, All time, This month)
    const quickPeriods = screen.getByRole('group', { name: 'Quick periods' });
    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(within(quickPeriods).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true'));
    expect(window.location.search).toMatch(/^\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);

    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'This week' }));
    await waitFor(() => expect(within(quickPeriods).getByRole('button', { name: 'This week' })).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'Last week' }));
    await waitFor(() => expect(within(quickPeriods).getByRole('button', { name: 'Last week' })).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'Past 6 months' }));
    await waitFor(() => expect(within(quickPeriods).getByRole('button', { name: 'Past 6 months' })).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'All time' }));
    await waitFor(() => expect(window.location.search).toBe('?period=all'));
    expect(screen.getByRole('button', { name: 'Remove filter Period: All dates' })).toBeInTheDocument();

    // Quick type tab filters immediately and removing its chip clears it
    fireEvent.click(screen.getByRole('button', { name: 'Income only' }));
    await waitFor(() => expect(window.location.search).toBe('?period=all&amountType=Credit'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Type: Income' }));
    await waitFor(() => expect(window.location.search).toBe('?period=all'));

    // Back to This month in one click
    fireEvent.click(within(quickPeriods).getByRole('button', { name: 'This month' }));
    await waitFor(() => expect(window.location.search).toBe(''));

    // Top Manage banks trigger opens the shared bank management dialog
    fireEvent.click(screen.getByRole('button', { name: 'Manage banks' }));
    const bankDialog = await screen.findByRole('dialog', { name: 'Manage banks' });
    fireEvent.click(within(bankDialog).getAllByRole('button', { name: 'Close' })[0]);

    // Quick-add transaction shows live formatted amount preview and one-click Yesterday chip
    const amountInput = screen.getByLabelText('Amount', { exact: true });
    fireEvent.change(amountInput, { target: { value: '12500' } });
    expect(await screen.findByText('= ₹12,500.00 INR')).toBeInTheDocument();

    const yesterdayButton = screen.getByRole('button', { name: 'Yesterday' });
    fireEvent.click(yesterdayButton);
    expect(yesterdayButton).toHaveAttribute('aria-pressed', 'true');
});
