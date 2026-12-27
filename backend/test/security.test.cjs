const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { Types } = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.JWT_ENCRYPT = randomBytes(48).toString('hex');
process.env.MONGO_CONNECT_URL = 'mongodb://127.0.0.1:27017';
process.env.FRONTEND_ORIGINS = 'http://localhost:3004';
process.env.SMTP_URL = '';
process.env.EMAIL_FROM = '';
process.env.Mail_Email = '';
process.env.Mail_Secret = '';
process.env.Mail_Subject = '';

const { createApp } = require('../dist/index');
const { userRegisterModel } = require('../dist/Models/UserRegister');
const { userAmountModel } = require('../dist/Models/Amount');
const { bankModel } = require('../dist/Models/Bank');
const { userOtpModel } = require('../dist/Models/UserRegisterOtp');
const { sessionModel } = require('../dist/Models/Session');
const { rateLimitModel } = require('../dist/Models/RateLimit');
const { statementImportLockModel } = require('../dist/Models/StatementImportLock');
const { releaseImportLease } = require('../dist/Service/StatementImport/lease');
const { hashOtp, hashRegistrationToken } = require('../dist/Security/otp');
const { validateAmount, validatePagination } = require('../dist/Validation/ValidateAddAmount');
const { validateBank } = require('../dist/Validation/ValidateBank');
const { validateBankMapping } = require('../dist/Validation/ValidateBankMapping');
const { resolveMajorAndMinorAmount } = require('../dist/Utils/currency');
const { validateSignUpUser, validateLogin, validateEmailChange } = require('../dist/Validation/SignUpValidation');

const origin = 'http://localhost:3004';
const user = new Types.ObjectId();
const otherUser = new Types.ObjectId();
const session = new Types.ObjectId();
const record = new Types.ObjectId().toString();
const bankId = new Types.ObjectId().toString();
const email = 'test@example.com';
let server;
let baseUrl;
let cookie;
let activeSession = true;
const validAmount = { amount: 123.45, amountType: 'Credit', description: 'Sample', amountDate: '2026-01-15' };

function authCookie(overrides = {}) {
    return `income_session=${jwt.sign({}, process.env.JWT_ENCRYPT, { algorithm: 'HS256', issuer: 'income-calculator', audience: 'income-calculator-web', subject: user.toString(), jwtid: session.toString(), expiresIn: '1h', ...overrides })}`;
}

function request(path, options = {}) {
    const { method = 'GET', body, auth = cookie, requestOrigin = origin } = options;
    return fetch(`${baseUrl}/api/v1/${path}`, {
        method,
        headers: {
            ...(requestOrigin ? { Origin: requestOrigin } : {}),
            ...(auth ? { Cookie: auth } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

before(async () => {
    mock.method(sessionModel, 'exists', async filter => activeSession && filter._id === session.toString() ? { _id: session } : null);
    mock.method(userRegisterModel, 'findById', id => ({ select: () => ({ lean: async () => id === user.toString() ? { _id: user, email, name: 'Test User' } : null }) }));
    mock.method(rateLimitModel, 'findByIdAndUpdate', async () => ({ hits: 1 }));
    cookie = authCookie();
    server = createApp(async () => {}).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    mock.restoreAll();
    await new Promise(resolve => server.close(resolve));
});

test('import lease cleanup keeps the original failure and logs only the error name', async t => {
    const lease = { _id: 'fixture-lock', token: 'fixture-token' };
    const removal = t.mock.method(statementImportLockModel, 'deleteOne', async filter => {
        assert.deepEqual(filter, lease);
        throw new TypeError('Synthetic network error with details');
    });
    const warn = t.mock.method(console, 'warn', () => {});
    const original = new Error('Original import failure');
    await assert.rejects(async () => {
        try {
            throw original;
        } finally {
            await releaseImportLease(lease);
        }
    }, error => error === original);
    assert.equal(removal.mock.callCount(), 1);
    assert.deepEqual(warn.mock.calls[0].arguments, ['Statement import lease cleanup failed:', 'TypeError']);
});

test('validates amounts, dates, pagination and passwords', () => {
    assert.equal(validateAmount(validAmount).error, undefined);
    assert.ok(validateAmount(undefined).error);
    assert.ok(validateLogin(undefined).error);
    for (const invalid of [{ amount: -1 }, { amount: 1.001 }, { amountType: 'Other' }, { amountDate: '2026-02-30' }, { description: 'a'.repeat(501) }, { bankName: 'SBI' }, { bankId: 'SBI' }, { bankId: { $ne: null } }, { user: otherUser }]) {
        assert.ok(validateAmount({ ...validAmount, ...invalid }).error);
    }
    assert.ok(validatePagination({ page: 1, limit: 101, month: 1, year: 2026 }).error);
    assert.equal(validatePagination({ page: '1', limit: '20', month: '1', year: '2026' }).error, undefined);
    assert.ok(validatePagination({ page: ['1', '2'], limit: '20', month: '1', year: '2026' }).error);
    const credentials = { name: ' Test User ', email: 'ledger42@example.com', password: 'M7!k2Zq@' };
    assert.equal(validateSignUpUser(credentials).error, undefined);
    assert.equal(validateSignUpUser(credentials).value.name, 'Test User');
    assert.ok(validateSignUpUser({ email, password: credentials.password }).error);
    assert.ok(validateSignUpUser({ ...credentials, name: { $ne: null } }).error);
    for (const [password, message] of [
        ['A1!bcde', /at least 8/],
        ['ab1!cdef', /uppercase/],
        ['AB1!CDEF', /lowercase/],
        ['Ab!cdefg', /number/],
        ['Ab1cdefg', /special character/],
        ['Ab1 cdef', /special character/],
        ['Te.st!12', /name or email username/],
        ['LEDger!1', /name or email username/],
        ['Ab1!' + 'é'.repeat(35), /72 UTF-8 bytes/],
    ]) {
        assert.match(validateSignUpUser({ ...credentials, password }).error?.message ?? '', message);
    }
    assert.equal(validateSignUpUser({ ...credentials, password: 'Ab1!' + 'a'.repeat(68) }).error, undefined);
    const emailChange = { name: 'Test User', email: 'new@example.com', confirmEmail: 'NEW@example.com', password: 'current-password' };
    assert.equal(validateEmailChange(emailChange).error, undefined);
    assert.ok(validateEmailChange({ ...emailChange, email: 'invalid-email', confirmEmail: 'invalid-email' }).error);
    assert.ok(validateEmailChange({ ...emailChange, confirmEmail: 'typo@example.com' }).error);
    assert.equal(validateAmount({ ...validAmount, bankId }).value.bankId, bankId);
    assert.equal(validateAmount({ ...validAmount, bankId: null }).error, undefined);
    assert.equal(validatePagination({ page: 1, limit: 10, from: '2026-01-01', to: '2026-01-31', bankId, amountType: 'Credit', search: 'Salary' }).error, undefined);
    assert.ok(validatePagination({ page: 1, limit: 10, from: '2026-02-01', to: '2026-01-31' }).error);
    assert.ok(validatePagination({ page: 1, limit: 10, month: 1, year: 2026, from: '2026-01-01', to: '2026-01-31' }).error);
    assert.equal(validatePagination({ page: 1, limit: 10, period: 'all', bankId: 'none' }).error, undefined);
    assert.equal(validateLogin({ email, password: 'short1!' }).error, undefined);
    assert.ok(validateLogin({ email: { $ne: null }, password: 'short1!' }).error);
});

test('requires trusted origin for mutations and a valid current session', async () => {
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: validAmount, requestOrigin: 'https://untrusted.example' })).status, 403);
    assert.equal((await request(`transactions/${record}`, { method: 'DELETE', requestOrigin: null })).status, 403);
    assert.equal((await request('auth/session', { auth: null })).status, 401);
    assert.equal((await request('auth/session', { auth: authCookie({ expiresIn: -1 }) })).status, 401);
    const response = await request('auth/session');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(await response.json(), { email, name: 'Test User' });
});

test('scopes update and delete queries to the authenticated user', async () => {
    const findBank = mock.method(bankModel, 'findOne', filter => ({ select: () => ({ lean: async () => {
        assert.equal(filter.user.toString(), user.toString());
        return filter._id === bankId ? { _id: bankId, name: 'SBI' } : null;
    } }) }));
    const update = mock.method(userAmountModel, 'updateOne', async (filter, changes) => {
        assert.equal(filter._id, record);
        assert.equal(filter.user.toString(), user.toString());
        assert.equal(changes.$set.amountDateMonth, 1);
        assert.equal(changes.$set.amountDateYear, 2026);
        assert.equal(changes.$set.bankName, 'SBI');
        assert.equal(changes.$set.bankId, bankId);
        return { matchedCount: 0 };
    });
    const remove = mock.method(userAmountModel, 'deleteOne', async filter => {
        assert.deepEqual(filter, { _id: record, user });
        return { deletedCount: 0 };
    });
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: { ...validAmount, bankId } })).status, 404);
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: { ...validAmount, bankId: new Types.ObjectId().toString() } })).status, 400);
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: { ...validAmount, bankName: 'SBI' } })).status, 400);
    assert.equal((await request(`transactions/${record}`, { method: 'DELETE' })).status, 404);
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: { ...validAmount, user: otherUser } })).status, 400);
    assert.equal((await request(`transactions/${record}`, { method: 'PUT', body: { ...validAmount, id: record } })).status, 400);
    assert.equal((await request('transactions/invalid-id', { method: 'PUT', body: validAmount })).status, 400);
    assert.equal((await request('transactions/invalid-id', { method: 'DELETE' })).status, 400);
    assert.equal(update.mock.callCount(), 1);
    assert.equal(remove.mock.callCount(), 1);
    update.mock.restore();
    remove.mock.restore();
    findBank.mock.restore();
});

test('login sets an HttpOnly expiring cookie and returns generic invalid-credential errors', async () => {
    const hash = await bcrypt.hash('legacy-password', 10);
    const find = mock.method(userRegisterModel, 'findOne', filter => ({ collation: () => ({ select: async () => filter.email === email ? { _id: user, name: 'Test User', email, password: hash } : null }) }));
    const create = mock.method(sessionModel, 'create', async () => ({ _id: session }));
    const badPassword = await request('auth/session', { method: 'POST', body: { email, password: 'wrong' }, auth: null });
    const unknownUser = await request('auth/session', { method: 'POST', body: { email: 'missing@example.com', password: 'wrong' }, auth: null });
    assert.equal(badPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.deepEqual(await badPassword.json(), await unknownUser.json());
    const response = await request('auth/session', { method: 'POST', body: { email, password: 'legacy-password' }, auth: null });
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Max-Age=3600/i);
    assert.deepEqual(await response.json(), { Message: 'Success', user: { name: 'Test User', email } });
    find.mock.restore();
    create.mock.restore();
});

test('registration challenges are bound to the initiating browser and consumed once', async () => {
    const registrationToken = randomBytes(32).toString('hex');
    const otp = '012345';
    const registrationHash = hashRegistrationToken(registrationToken);
    const otpHash = hashOtp(email, otp);
    let consumed = false;
    const challengeId = new Types.ObjectId();
    const challenge = { _id: challengeId, name: 'Test User', otpHash, passwordHash: 'already-hashed' };
    const find = mock.method(userOtpModel, 'findOneAndUpdate', filter => ({ select: async () => {
        assert.equal(filter.attempts.$lt, 5);
        assert.ok(filter.expiresAt.$gt instanceof Date);
        if (consumed || filter.registrationHash !== registrationHash) return null;
        return challenge;
    } }));
    const consume = mock.method(userOtpModel, 'findOneAndDelete', async filter => {
        assert.equal(filter.registrationHash, registrationHash);
        assert.equal(filter.otpHash, otpHash);
        if (consumed) return null;
        consumed = true;
        return challenge;
    });
    const createUser = mock.method(userRegisterModel, 'create', async value => {
        assert.deepEqual(value, { name: 'Test User', email, password: 'already-hashed' });
        return { _id: user, name: 'Test User', email };
    });
    const createSession = mock.method(sessionModel, 'create', async () => ({ _id: session }));
    const submit = (token, code) => request('auth/registrations/verify', { method: 'POST', body: { email, registrationToken: token, otp: code }, auth: null });
    assert.equal((await submit(randomBytes(32).toString('hex'), otp)).status, 400);
    assert.equal((await submit(registrationToken, '123456')).status, 400);
    const verified = await submit(registrationToken, otp);
    assert.equal(verified.status, 201);
    assert.deepEqual(await verified.json(), { Message: 'Success', user: { name: 'Test User', email } });
    assert.equal((await submit(registrationToken, otp)).status, 400);
    assert.equal(createUser.mock.callCount(), 1);
    for (const m of [find, consume, createUser, createSession]) m.mock.restore();
});

test('updates only the authenticated user name and rejects other profile fields', async () => {
    const update = mock.method(userRegisterModel, 'updateOne', async (filter, change) => {
        assert.equal(filter._id.toString(), user.toString());
        assert.deepEqual(change, { $set: { name: 'New Name' } });
        return { matchedCount: 1 };
    });
    assert.equal((await request('users/me', { method: 'PUT', body: { name: 'New Name' }, auth: null })).status, 401);
    assert.equal((await request('users/me', { method: 'PUT', body: { name: 'New Name', email: 'other@example.com' } })).status, 400);
    const result = await request('users/me', { method: 'PUT', body: { name: ' New Name ' } });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { name: 'New Name', email });
    assert.equal(update.mock.callCount(), 1);
    update.mock.restore();
});

test('logout revokes the server session and clears the cookie', async () => {
    const revoke = mock.method(sessionModel, 'deleteOne', async filter => {
        assert.equal(filter._id, session.toString());
        assert.equal(filter.user, user.toString());
        activeSession = false;
        return { deletedCount: 1 };
    });
    const response = await request('auth/session', { method: 'DELETE' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /income_session=;/);
    assert.equal((await request('auth/session')).status, 401);
    revoke.mock.restore();
});

test('validates structural bank mappings and rejects duplicate roles, invalid bounds, or sensitive fields', () => {
    const valid = {
        schemaVersion: '1',
        parserId: 'generic-text-statement',
        parserVersion: '1',
        hasHeader: true,
        columns: [
            { role: 'date', x: 400, right: 1500 },
            { role: 'description', x: 1800, right: 4500 },
            { role: 'debit', x: 5200, right: 6600 },
            { role: 'credit', x: 6900, right: 8300 },
            { role: 'balance', x: 8500, right: 9600 },
        ],
        mapping: { mode: 'separate', dateOrder: 'day-first', date: 0, description: 1, debit: 2, credit: 3, balance: 4 },
    };
    assert.equal(validateBankMapping(valid).error, undefined);
    for (const bad of [
        { ...valid, schemaVersion: '2' },
        { ...valid, parserId: 'hdfc-text' },
        { ...valid, rawHeader: 'Booked' },
        { ...valid, statementHash: 'a'.repeat(64) },
        { ...valid, columns: [{ role: 'date', x: 400, right: 1500 }] },
        { ...valid, columns: [{ ...valid.columns[0], label: 'Date' }, ...valid.columns.slice(1)] },
        { ...valid, columns: [{ role: 'date', x: 400, right: 300 }, ...valid.columns.slice(1)] },
        { ...valid, columns: [valid.columns[1], valid.columns[0], ...valid.columns.slice(2)] },
        { ...valid, hasHeader: false },
        { ...valid, mapping: { ...valid.mapping, debit: 1 } },
        { ...valid, mapping: { ...valid.mapping, balance: 5 } },
        { ...valid, mapping: { mode: 'separate', dateOrder: 'day-first', date: 0 } },
        { ...valid, mapping: { mode: 'typed', dateOrder: 'day-first', date: 0, amount: 2 } },
        { ...valid, mapping: { mode: 'signed', dateOrder: 'day-first', date: 0, amount: 2, direction: 3 } },
    ]) {
        assert.ok(validateBankMapping(bad).error);
    }
});

test('validates multi-currency allowlist, exponents, and base-10 minor-unit serialization', () => {
    assert.equal(validateBank({ name: 'USD Checking', currency: 'USD' }).error, undefined);
    assert.ok(validateBank({ name: 'Invalid', currency: 'BTC' }).error);
    assert.equal(validateAmount({ ...validAmount, currency: 'USD', amountMinor: '12345' }).error, undefined);
    assert.equal(validateAmount({ amountType: 'Debit', amountDate: '2026-01-15', description: 'Tokyo', currency: 'JPY', amountMinor: '500' }).error, undefined);
    assert.ok(validateAmount({ ...validAmount, amount: 12.34, currency: 'USD', amountMinor: '1235' }).error);
    assert.ok(validateAmount({ ...validAmount, amount: 12.5, currency: 'JPY' }).error);
    assert.equal(resolveMajorAndMinorAmount({ amount: 12.345, currency: 'KWD' }).amountMinor, '12345');
    assert.ok(resolveMajorAndMinorAmount({ amount: 12.345, currency: 'USD' }).error);
    assert.ok(resolveMajorAndMinorAmount({ amount: 12.5, currency: 'JPY' }).error);
});
