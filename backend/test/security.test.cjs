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
delete process.env.SMTP_URL;
delete process.env.EMAIL_FROM;

const { createApp } = require('../dist/index');
const { userRegisterModel } = require('../dist/Models/UserRegister');
const { userAmountModel } = require('../dist/Models/Amount');
const { userOtpModel } = require('../dist/Models/UserRegisterOtp');
const { sessionModel } = require('../dist/Models/Session');
const { rateLimitModel } = require('../dist/Models/RateLimit');
const { hashOtp, hashRegistrationToken } = require('../dist/Security/otp');
const { validateAddAmount, validatePagination } = require('../dist/Validation/ValidateAddAmount');
const { validateSignUpUser, validateLogin } = require('../dist/Validation/SignUpValidation');

const origin = 'http://localhost:3004';
const user = new Types.ObjectId();
const otherUser = new Types.ObjectId();
const session = new Types.ObjectId();
const record = new Types.ObjectId().toString();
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
    return fetch(`${baseUrl}/${path}`, {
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
    mock.method(userRegisterModel, 'findById', id => ({ select: () => ({ lean: async () => id === user.toString() ? { _id: user, email } : null }) }));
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

test('validates amounts, dates, pagination and passwords', () => {
    assert.equal(validateAddAmount(validAmount).error, undefined);
    assert.ok(validateAddAmount(undefined).error);
    assert.ok(validateLogin(undefined).error);
    for (const invalid of [{ amount: -1 }, { amount: 1.001 }, { amountType: 'Other' }, { amountDate: '2026-02-30' }, { description: 'a'.repeat(501) }, { user: otherUser }]) {
        assert.ok(validateAddAmount({ ...validAmount, ...invalid }).error);
    }
    assert.ok(validatePagination({ pageNo: 1, rowPerPage: 101, month: 1, year: 2026 }).error);
    assert.ok(validateSignUpUser({ email, password: 'short1!' }).error);
    assert.ok(validateSignUpUser({ email, password: 'é'.repeat(37) }).error);
    assert.equal(validateLogin({ email, password: 'short1!' }).error, undefined);
    assert.ok(validateLogin({ email: { $ne: null }, password: 'short1!' }).error);
});

test('requires trusted origin for mutations and a valid current session', async () => {
    assert.equal((await request('updateUserData', { method: 'PUT', body: { ...validAmount, id: record }, requestOrigin: 'https://untrusted.example' })).status, 403);
    assert.equal((await request('deleteUserData?id=' + record, { method: 'DELETE', requestOrigin: null })).status, 403);
    assert.equal((await request('session', { auth: null })).status, 401);
    assert.equal((await request('session', { auth: authCookie({ expiresIn: -1 }) })).status, 401);
    const response = await request('session');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(await response.json(), { email });
});

test('scopes update and delete queries to the authenticated user', async () => {
    const update = mock.method(userAmountModel, 'updateOne', async (filter, changes) => {
        assert.equal(filter._id, record);
        assert.equal(filter.user.toString(), user.toString());
        assert.equal(changes.$set.amountDateMonth, 1);
        assert.equal(changes.$set.amountDateYear, 2026);
        return { matchedCount: 0 };
    });
    const remove = mock.method(userAmountModel, 'deleteOne', async filter => {
        assert.deepEqual(filter, { _id: record, user });
        return { deletedCount: 0 };
    });
    assert.equal((await request('updateUserData', { method: 'PUT', body: { ...validAmount, id: record } })).status, 404);
    assert.equal((await request('deleteUserData?id=' + record, { method: 'DELETE' })).status, 404);
    assert.equal((await request('updateUserData', { method: 'PUT', body: { ...validAmount, id: record, user: otherUser } })).status, 400);
    assert.equal((await request('deleteUserData?id[$ne]=anything', { method: 'DELETE' })).status, 400);
    assert.equal(update.mock.callCount(), 1);
    assert.equal(remove.mock.callCount(), 1);
    update.mock.restore();
    remove.mock.restore();
});

test('login sets an HttpOnly expiring cookie and returns generic invalid-credential errors', async () => {
    const hash = await bcrypt.hash('legacy-password', 10);
    const find = mock.method(userRegisterModel, 'findOne', filter => ({ collation: () => ({ select: async () => filter.email === email ? { _id: user, password: hash } : null }) }));
    const create = mock.method(sessionModel, 'create', async () => ({ _id: session }));
    const badPassword = await request('userLogIn', { method: 'POST', body: { email, password: 'wrong' }, auth: null });
    const unknownUser = await request('userLogIn', { method: 'POST', body: { email: 'missing@example.com', password: 'wrong' }, auth: null });
    assert.equal(badPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.deepEqual(await badPassword.json(), await unknownUser.json());
    const response = await request('userLogIn', { method: 'POST', body: { email, password: 'legacy-password' }, auth: null });
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Max-Age=3600/i);
    assert.deepEqual(await response.json(), { Message: 'Success' });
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
    const challenge = { _id: challengeId, otpHash, passwordHash: 'already-hashed' };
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
        assert.deepEqual(value, { email, password: 'already-hashed' });
        return { _id: user };
    });
    const createSession = mock.method(sessionModel, 'create', async () => ({ _id: session }));
    const submit = (token, code) => request('checkUserOtp', { method: 'POST', body: { email, registrationToken: token, otp: code }, auth: null });
    assert.equal((await submit(randomBytes(32).toString('hex'), otp)).status, 400);
    assert.equal((await submit(registrationToken, '123456')).status, 400);
    assert.equal((await submit(registrationToken, otp)).status, 201);
    assert.equal((await submit(registrationToken, otp)).status, 400);
    assert.equal(createUser.mock.callCount(), 1);
    for (const m of [find, consume, createUser, createSession]) m.mock.restore();
});

test('logout revokes the server session and clears the cookie', async () => {
    const revoke = mock.method(sessionModel, 'deleteOne', async filter => {
        assert.equal(filter._id, session.toString());
        assert.equal(filter.user, user.toString());
        activeSession = false;
        return { deletedCount: 1 };
    });
    const response = await request('logout', { method: 'POST', body: {} });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /income_session=;/);
    assert.equal((await request('session')).status, 401);
    revoke.mock.restore();
});
