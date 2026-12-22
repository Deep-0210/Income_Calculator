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
    await screen.findByRole('button', { name: 'Log-In' });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/session'), expect.objectContaining({ credentials: 'include' }));
});

test('logs in using the cookie-backed API and displays a protected dashboard', async () => {
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/userLogIn')) return json({ Message: 'Success' });
        return json(emptyAmounts);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Log-In' });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'USER@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'legacy-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log-In' }));
    await screen.findByRole('button', { name: 'Log-Out' });
    await screen.findByText('No records for this month.');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/userLogIn'), expect.objectContaining({ credentials: 'include', body: JSON.stringify({ email: 'user@example.com', password: 'legacy-password' }) }));
    expect(window.localStorage.getItem('token')).toBeNull();
});

test('registration sends the password only once and verifies the code using its challenge token', async () => {
    window.history.replaceState({}, '', '/sign-up');
    const registrationToken = 'a'.repeat(64);
    const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/session')) return json({ Message: 'Unauthorized Access' }, 401);
        if (url.endsWith('/checkRegisterUser')) return json({ Message: 'Code requested', registrationToken });
        if (url.endsWith('/checkUserOtp')) return json({ Message: 'Success' }, 201);
        return json(emptyAmounts);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('button', { name: 'Sign-Up' });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-long-secure-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign-Up' }));
    const otp = await screen.findByLabelText('Registration code');
    fireEvent.change(otp, { target: { value: '012345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByRole('button', { name: 'Log-Out' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/checkUserOtp'), expect.objectContaining({ body: JSON.stringify({ email: 'user@example.com', registrationToken, otp: '012345' }) })));
});
