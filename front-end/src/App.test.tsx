import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';

const emptyAmounts = { DebitData: [], CreditData: [], UserAllDAta: [], length: 0, userTotalDebit: [], userTotalCredit: [] };

function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
    window.history.replaceState({}, '', '/');
    const storage = new Map<string, string>([['token', 'legacy-token']]);
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
    });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('checks the server session and removes the legacy browser-stored token', async () => {
    const fetchMock = vi.fn(async () => json({ Message: 'Unauthorized Access' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/session'), expect.objectContaining({ method: 'GET', credentials: 'include' }));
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
    const id = '0123456789abcdef01234567';
    const sbi = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'SBI' };
    const hdfc = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'HDFC' };
    const entry = { _id: id, amount: 25, amountType: 'Debit', bankId: sbi._id, bankName: sbi.name, description: 'Sample expense', date: '2026-01-15' };
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path === '/api/v1/auth/session' && options?.method === 'GET') return json({ name: 'Test User', email: 'user@example.com' });
        if (path === '/api/v1/banks') {
            if (options?.method === 'GET') return json([sbi]);
            if (options?.method === 'POST') return json(hdfc, 201);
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
    await screen.findByText('Sample expense');
    expect(screen.getByRole('cell', { name: 'SBI' })).toBeInTheDocument();
    const bankSelect = screen.getByLabelText('Bank / account', { exact: false });
    expect(bankSelect.tagName).toBe('SELECT');
    await waitFor(() => expect(bankSelect).toBeEnabled());
    expect(bankSelect).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Add bank' }));
    fireEvent.change(screen.getByLabelText('Bank name'), { target: { value: 'HDFC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save bank' }));
    await waitFor(() => expect(bankSelect).toHaveValue(hdfc._id));
    fireEvent.change(screen.getByLabelText('Amount', { exact: true }), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Income' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-01-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/transactions$/), expect.objectContaining({ method: 'POST', body: JSON.stringify({ amount: 100, amountType: 'Credit', bankId: hdfc._id, description: '', amountDate: '2026-01-15' }) })));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(bankSelect).toHaveValue(sbi._id);
    fireEvent.change(screen.getByLabelText('Amount', { exact: true }), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'PUT', body: JSON.stringify({ amount: 30, amountType: 'Debit', bankId: sbi._id, description: 'Sample expense', amountDate: '2026-01-15' }) })));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add transaction' })).toBeEnabled());
    expect(screen.getByLabelText('Amount', { exact: true })).toHaveValue('');
    expect(screen.getByRole('radio', { name: 'Expense' })).not.toBeChecked();
    expect(bankSelect).toHaveValue('');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions/${id}`), expect.objectContaining({ method: 'DELETE' })));
});

test('applies bank, type, search and custom date filters to the transaction API and resets the period', async () => {
    const bank = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'SBI' };
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ name: 'Test User', email: 'user@example.com' });
        if (url.endsWith('/api/v1/banks')) return json([bank]);
        if (url.includes('/api/v1/transactions?')) return json({ ...emptyAmounts, totalCount: 0 });
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByText('No records for this month.');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'range' } });
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-01-31' } });
    const bankFilter = screen.getByLabelText('Bank', { exact: true });
    await waitFor(() => expect(bankFilter).toHaveTextContent('SBI'));
    fireEvent.change(bankFilter, { target: { value: bank._id } });
    fireEvent.change(screen.getByLabelText('Type', { exact: true }), { target: { value: 'Debit' } });
    fireEvent.change(screen.getByLabelText('Search description'), { target: { value: 'Groceries' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByText('No transactions match these filters.');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/api/v1/transactions?page=1&limit=10&from=2026-01-01&to=2026-01-31&bankId=${bank._id}&amountType=Debit&search=Groceries`), expect.objectContaining({ method: 'GET' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await screen.findByText('No records for this month.');
    expect(screen.getByLabelText('Period')).toHaveValue('month');
    expect(bankFilter).toHaveValue('');
});

test('allows an existing user to add a missing name and updates the displayed profile', async () => {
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
    expect(fetchMock).toHaveBeenCalledTimes(1);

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
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/api/v1/auth/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/api/v1/auth/registrations')) return json({ Message: 'Code requested', registrationToken });
        if (url.endsWith('/api/v1/auth/registrations/verify')) return json({ Message: 'Success', user: { name: 'New User', email: 'user@example.com' } }, 201);
        if (url.includes('/api/v1/transactions?')) return json(emptyAmounts);
        if (url.endsWith('/api/v1/banks')) return json([]);
        return json({ Message: 'Route not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Send verification code' });
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'New User' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-long-secure-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
    const otp = await screen.findByLabelText('Registration code');
    expect(window.location.pathname).toBe('/verify-email');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'user@example.com', password: 'a-long-secure-password', name: 'New User' }) }));
    fireEvent.change(otp, { target: { value: '012345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByRole('button', { name: 'Sign out' });
    expect(screen.getByText('Welcome, New User')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/auth/registrations/verify'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'user@example.com', registrationToken, otp: '012345' }) })));
    expect(window.location.pathname).toBe('/dashboard');
});
