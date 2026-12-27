const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const origin = 'http://localhost:3004';
const tempPrefix = 'income-calculator-test-';
let dbDirectory;
let mongo;
let mongoClosed;
let server;
let baseUrl;
let otp;
let failRegistrationMail = false;
let userRegisterModel;
let userOtpModel;
let userAmountModel;
let emailChangeModel;
let rateLimitModel;
const emailChangeCodes = new Map();
const resetCodes = new Map();
const resetNotices = new Set();
let holdResetDelivery;

async function freePort() {
    const socket = net.createServer();
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    return port;
}

async function waitForMongo(port) {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
        if (mongo.exitCode !== null) throw new Error('Temporary MongoDB stopped before becoming ready.');
        const connected = await new Promise(resolve => {
            const socket = net.createConnection({ port, host: '127.0.0.1' });
            socket.once('connect', () => { socket.destroy(); resolve(true); });
            socket.once('error', () => resolve(false));
        });
        if (connected) return;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Temporary MongoDB did not start.');
}

before(async () => {
    dbDirectory = await fs.mkdtemp(path.join(os.tmpdir(), tempPrefix));
    const port = await freePort();
    mongo = spawn('mongod', ['--dbpath', dbDirectory, '--bind_ip', '127.0.0.1', '--port', String(port), '--logpath', path.join(dbDirectory, 'mongod.log')], { windowsHide: true, stdio: 'ignore' });
    mongoClosed = new Promise(resolve => mongo.once('close', resolve));
    await Promise.race([waitForMongo(port), new Promise((_, reject) => mongo.once('error', reject))]);
    process.env.NODE_ENV = 'test';
    process.env.JWT_ENCRYPT = crypto.randomBytes(48).toString('hex');
    process.env.MONGO_CONNECT_URL = `mongodb://127.0.0.1:${port}`;
    process.env.FRONTEND_ORIGINS = origin;
    process.env.SMTP_URL = 'smtp://localhost:2525';
    process.env.EMAIL_FROM = 'no-reply@example.com';
    process.env.Mail_Email = '';
    process.env.Mail_Secret = '';
    process.env.Mail_Subject = '';
    const otpUtil = require('../dist/Security/otp');
    otpUtil.sendOtp = async (_email, code) => {
        if (failRegistrationMail) throw new Error('Simulated mail failure');
        otp = code;
    };
    otpUtil.sendEmailChangeCode = async (email, code, destination) => { emailChangeCodes.set(destination, { email, code }); };
    otpUtil.sendPasswordResetCode = async (email, code) => {
        if (holdResetDelivery) await holdResetDelivery;
        resetCodes.set(email, code);
    };
    otpUtil.sendPasswordResetNotice = async email => { resetNotices.add(email); };
    ({ userRegisterModel } = require('../dist/Models/UserRegister'));
    ({ userOtpModel } = require('../dist/Models/UserRegisterOtp'));
    ({ userAmountModel } = require('../dist/Models/Amount'));
    ({ emailChangeModel } = require('../dist/Models/EmailChange'));
    ({ rateLimitModel } = require('../dist/Models/RateLimit'));
    const { createApp } = require('../dist/index');
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200, 'Database connection and indexes initialized');
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    if (mongo) {
        mongo.kill();
        await mongoClosed;
    }
    if (dbDirectory) {
        const resolvedDirectory = await fs.realpath(dbDirectory);
        const resolvedTemp = await fs.realpath(os.tmpdir());
        if (path.dirname(resolvedDirectory) === resolvedTemp && path.basename(resolvedDirectory).startsWith(tempPrefix)) {
            await fs.rm(resolvedDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
    }
});

async function api(endpoint, method = 'GET', data, cookie) {
    return fetch(`${baseUrl}/api/v1/${endpoint}`, {
        method,
        headers: { Origin: origin, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: data === undefined ? undefined : JSON.stringify(data),
    });
}

function cookieOf(response) {
    const header = response.headers.get('set-cookie');
    assert.ok(header);
    return header.split(';')[0];
}

// These fixtures exercise authenticated data routes. Login behavior is covered separately.
async function sessionFor(user) {
    const { setSession } = require('../dist/Security/session');
    let cookie;
    await setSession({ cookies: {} }, { cookie: (name, value) => { cookie = `${name}=${value}`; } }, user._id.toString(), user.sessionVersion);
    return cookie;
}

async function waitFor(predicate) {
    const deadline = Date.now() + 3000;
    while (!predicate()) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for password reset email');
        await delay(20);
    }
}

async function requestReset(email) {
    const response = await api('auth/password-resets', 'POST', { email });
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.match(body.resetToken, /^[a-f0-9]{64}$/);
    return body;
}

test('registration, login, user-isolated CRUD, totals, pagination and logout with real MongoDB', async () => {
    const firstEmail = 'first@example.com';
    const password = 'Ab1!' + 'a'.repeat(68);
    const signup = await api('auth/registrations', 'POST', { name: 'First User', email: firstEmail, password });
    assert.equal(signup.status, 200);
    const { registrationToken } = await signup.json();
    assert.match(otp, /^\d{6}$/);
    const challenge = await userOtpModel.findOne({ email: firstEmail }).select('+otpHash +passwordHash +registrationHash').lean();
    assert.equal(challenge.name, 'First User');
    assert.ok(challenge.otpHash && challenge.otpHash !== otp);
    assert.ok(challenge.passwordHash && challenge.passwordHash !== password);
    assert.ok(challenge.registrationHash && challenge.registrationHash !== registrationToken);
    assert.ok(challenge.expiresAt > new Date());
    const originalCode = otp;
    const resendBody = { email: firstEmail, registrationToken };
    assert.equal((await api('auth/registrations/resend', 'POST', resendBody)).status, 429);
    const cooldownId = crypto.createHmac('sha256', process.env.JWT_ENCRYPT).update(`cooldown:registration:${firstEmail}`).digest('hex');
    await rateLimitModel.updateOne({ _id: cooldownId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await userOtpModel.updateOne({ email: firstEmail }, { $set: { updatedAt: new Date(Date.now() - 61_000) } }, { timestamps: false });
    failRegistrationMail = true;
    assert.equal((await api('auth/registrations/resend', 'POST', resendBody)).status, 503);
    failRegistrationMail = false;
    const preserved = await userOtpModel.findOne({ email: firstEmail }).select('+otpHash').lean();
    assert.equal(preserved.otpHash, challenge.otpHash);
    assert.equal(preserved.expiresAt.getTime(), challenge.expiresAt.getTime());
    assert.equal((await api('auth/registrations/resend', 'POST', resendBody)).status, 200);
    assert.notEqual(otp, originalCode);
    const resent = await userOtpModel.findOne({ email: firstEmail }).select('+passwordHash +registrationHash').lean();
    assert.equal(resent.passwordHash, challenge.passwordHash);
    assert.equal(resent.registrationHash, challenge.registrationHash);
    assert.equal((await api('auth/registrations/verify', 'POST', { ...resendBody, otp: originalCode })).status, 400);
    const verified = await api('auth/registrations/verify', 'POST', { email: firstEmail, registrationToken, otp });
    assert.equal(verified.status, 201);
    assert.deepEqual((await verified.json()).user, { name: 'First User', email: firstEmail });
    assert.equal(await userOtpModel.countDocuments({ email: firstEmail }), 0);
    const firstCookie = cookieOf(verified);
    assert.equal((await api('auth/session', 'POST', { email: firstEmail, password: password + 'extra' })).status, 401);
    assert.equal((await api('auth/registrations/verify', 'POST', { email: firstEmail, registrationToken, otp })).status, 400);
    assert.equal((await api('auth/registrations', 'POST', { name: 'Another Name', email: 'FIRST@example.com', password })).status, 429);
    await rateLimitModel.updateOne({ _id: cooldownId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const duplicate = await api('auth/registrations', 'POST', { name: 'Another Name', email: 'FIRST@example.com', password });
    assert.equal(duplicate.status, 200);
    assert.equal(await userRegisterModel.countDocuments(), 1);

    // A second account uses a legacy cost-10 bcrypt password hash.
    const secondEmail = 'second@example.com';
    const legacyPassword = password + 'legacy-extra';
    const legacyUser = await userRegisterModel.create({ email: secondEmail, password: await bcrypt.hash(legacyPassword, 10) });
    await userRegisterModel.collection.updateOne({ _id: legacyUser._id }, { $unset: { name: '' } });
    const login = await api('auth/session', 'POST', { email: secondEmail.toUpperCase(), password: legacyPassword });
    assert.equal(login.status, 200);
    assert.deepEqual((await login.json()).user, { name: '', email: secondEmail });
    const secondCookie = cookieOf(login);
    const profile = await api('users/me', 'PUT', { name: 'Existing User' }, secondCookie);
    assert.equal(profile.status, 200);
    assert.deepEqual(await profile.json(), { name: 'Existing User', email: secondEmail });
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, secondCookie)).json(), { name: 'Existing User', email: secondEmail });

    const amount = { amount: 100.25, amountType: 'Credit', description: 'Salary', amountDate: '2026-01-01' };
    assert.equal((await api('transactions', 'POST', amount, firstCookie)).status, 201);
    // Seed the historical free-text record before the user's first bank-linking request.
    const firstUser = await userRegisterModel.findOne({ email: firstEmail }).lean();
    await userAmountModel.collection.updateOne(
        { user: firstUser._id, description: 'Salary' },
        { $set: { bankName: 'Axis' }, $unset: { bankId: '' } },
    );
    const sbiResponse = await api('banks', 'POST', { name: 'SBI' }, firstCookie);
    assert.equal(sbiResponse.status, 201);
    const sbi = await sbiResponse.json();
    const hdfcResponse = await api('banks', 'POST', { name: 'HDFC' }, firstCookie);
    assert.equal(hdfcResponse.status, 201);
    const hdfc = await hdfcResponse.json();
    assert.equal((await api('banks', 'POST', { name: ' sbi ' }, firstCookie)).status, 409);
    const otherBankResponse = await api('banks', 'POST', { name: 'SBI' }, secondCookie);
    assert.equal(otherBankResponse.status, 201);
    const otherBank = await otherBankResponse.json();
    assert.notEqual(otherBank._id, sbi._id);

    assert.equal((await api('transactions', 'POST', { ...amount, bankName: 'SBI' }, firstCookie)).status, 400);
    assert.equal((await api('transactions', 'POST', { ...amount, bankId: otherBank._id }, firstCookie)).status, 400);
    const expense = { ...amount, amount: 12.5, amountType: 'Debit', description: 'Groceries [card]', amountDate: '2026-01-15', bankId: sbi._id };
    assert.equal((await api('transactions', 'POST', expense, firstCookie)).status, 201);
    assert.equal((await api('transactions', 'POST', { ...amount, amount: 999 }, secondCookie)).status, 201);
    const imported = await api('banks', 'GET', undefined, firstCookie);
    assert.equal(imported.status, 200);
    const banks = await imported.json();
    assert.deepEqual(banks.map(bank => bank.name), ['Axis', 'HDFC', 'SBI']);
    assert.equal((await userAmountModel.findOne({ bankName: 'Axis' }).lean()).bankId.toString(), banks[0]._id);
    assert.deepEqual((await (await api('banks', 'GET', undefined, secondCookie)).json()).map(bank => bank._id), [otherBank._id]);
    const query = new URLSearchParams({ page: '1', limit: '1', month: '1', year: '2026' });
    await userAmountModel.collection.updateOne({ user: legacyUser._id }, { $unset: { bankName: '' } });
    const legacyRecords = await api(`transactions?${query}`, 'GET', undefined, secondCookie);
    assert.equal(legacyRecords.status, 200);
    const legacyResult = await legacyRecords.json();
    assert.equal(legacyResult.UserAllDAta[0].bankName, undefined);
    assert.equal(legacyResult.userTotalCredit[0].totalCreditAmount, 999);
    const firstRecords = await api(`transactions?${query}`, 'GET', undefined, firstCookie);
    assert.equal(firstRecords.status, 200);
    const result = await firstRecords.json();
    assert.equal(result.length, 2);
    assert.equal(result.UserAllDAta.length, 1);
    assert.equal(result.UserAllDAta[0].bankName, 'SBI');
    assert.equal(result.UserAllDAta[0].bankId, sbi._id);
    assert.equal(result.totalCount, 2);
    assert.equal(result.userTotalCredit[0].totalCreditAmount, 100.25);
    assert.equal(result.userTotalDebit[0].totalDebitAmount, 12.5);
    const filteredQuery = new URLSearchParams({ page: '1', limit: '10', from: '2026-01-10', to: '2026-01-31', bankId: sbi._id, amountType: 'Debit', search: '[card]' });
    const filtered = await api(`transactions?${filteredQuery}`, 'GET', undefined, firstCookie);
    assert.equal(filtered.status, 200);
    const filteredResult = await filtered.json();
    assert.equal(filteredResult.totalCount, 1);
    assert.equal(filteredResult.DebitData[0].totalDebitAmount, 12.5);
    assert.equal(filteredResult.CreditData[0].totalCreditAmount, 0);
    assert.equal(filteredResult.userTotalCredit[0].totalCreditAmount, 0);
    assert.equal(filteredResult.overallTotalCredit, 100.25);
    assert.equal(filteredResult.overallTotalDebit, 12.5);
    assert.equal((await api(`transactions?page=1&limit=10&period=all&bankId=${otherBank._id}`, 'GET', undefined, firstCookie)).status, 400);
    const noBank = await api('transactions?page=1&limit=10&period=all&bankId=none', 'GET', undefined, secondCookie);
    assert.equal(noBank.status, 200);
    assert.equal((await noBank.json()).totalCount, 1);
    const recordId = result.UserAllDAta[0]._id;
    assert.equal((await api(`transactions/${recordId}`, 'PUT', amount, secondCookie)).status, 404);
    assert.equal((await api(`transactions/${recordId}`, 'DELETE', undefined, secondCookie)).status, 404);
    assert.equal((await api(`transactions/${recordId}`, 'PUT', { ...amount, amount: 125.75 }, firstCookie)).status, 200);
    assert.equal((await userAmountModel.findById(recordId).lean()).bankName, 'SBI');
    assert.equal((await api(`transactions/${recordId}`, 'PUT', { ...amount, amount: 125.75, bankId: hdfc._id }, firstCookie)).status, 200);
    assert.equal((await userAmountModel.findById(recordId).lean()).bankName, 'HDFC');
    assert.equal((await api(`transactions/${recordId}`, 'PUT', { ...amount, bankId: null }, firstCookie)).status, 200);
    assert.equal((await userAmountModel.findById(recordId).lean()).bankId, null);
    assert.equal((await api(`transactions/${recordId}`, 'DELETE', undefined, firstCookie)).status, 200);
    assert.equal(await userAmountModel.countDocuments(), 2);

    // Bank update and delete: scoped to user, syncs/clears transaction bank metadata.
    assert.equal((await api(`banks/${hdfc._id}`, 'PUT', { name: 'Stolen' }, secondCookie)).status, 404);
    assert.equal((await api(`banks/${hdfc._id}`, 'DELETE', undefined, secondCookie)).status, 404);
    assert.equal((await api(`banks/${hdfc._id}`, 'PUT', { name: ' sbi ' }, firstCookie)).status, 409);
    const linked = await api('transactions', 'POST', { ...amount, description: 'Bank CRUD check', bankId: hdfc._id }, firstCookie);
    assert.equal(linked.status, 201);
    const renamed = await api(`banks/${hdfc._id}`, 'PUT', { name: 'HDFC Savings' }, firstCookie);
    assert.equal(renamed.status, 200);
    assert.equal((await renamed.json()).name, 'HDFC Savings');
    assert.equal((await userAmountModel.findOne({ description: 'Bank CRUD check' }).lean()).bankName, 'HDFC Savings');
    assert.equal((await api(`banks/${hdfc._id}`, 'DELETE', undefined, firstCookie)).status, 200);
    const unassigned = await userAmountModel.findOne({ description: 'Bank CRUD check' }).lean();
    assert.equal(unassigned.bankId, null);
    assert.equal(unassigned.bankName, '');
    const banksAfterDelete = await (await api('banks', 'GET', undefined, firstCookie)).json();
    assert.deepEqual(banksAfterDelete.map(bank => bank.name), ['Axis', 'SBI']);
    assert.equal((await api(`transactions/${unassigned._id}`, 'DELETE', undefined, firstCookie)).status, 200);
    assert.equal(await userAmountModel.countDocuments(), 2);

    assert.equal((await api('auth/session', 'DELETE', undefined, firstCookie)).status, 200);
    assert.equal((await api('auth/session', 'GET', undefined, firstCookie)).status, 401);
    assert.equal((await api('auth/session', 'GET', undefined, secondCookie)).status, 200);
});

test('changes the login email only after password reauthentication and both session-bound codes', async () => {
    const currentEmail = 'change-current@example.com';
    const newEmail = 'change-new@example.com';
    const password = 'R9!xT6w@';
    const user = await userRegisterModel.create({ name: 'Email Change User', email: currentEmail, password: await bcrypt.hash(password, 12) });
    const otherAddress = 'already-used@example.com';
    await userRegisterModel.create({ name: 'Other User', email: otherAddress, password: await bcrypt.hash(password, 12) });
    const originalSession = cookieOf(await api('auth/session', 'POST', { email: currentEmail, password }));
    const otherSession = cookieOf(await api('auth/session', 'POST', { email: currentEmail, password }));
    const pendingReset = await requestReset(currentEmail);
    await waitFor(() => resetCodes.has(currentEmail));
    const bank = await (await api('banks', 'POST', { name: 'Example Bank' }, originalSession)).json();
    assert.equal((await api('transactions', 'POST', { amount: 10, amountType: 'Credit', amountDate: '2026-01-15', bankId: bank._id }, originalSession)).status, 201);
    const request = { name: 'Updated User', email: newEmail, confirmEmail: newEmail, password };
    assert.equal((await api('users/me/email-change', 'POST', request)).status, 401);
    assert.equal((await api('users/me/email-change', 'POST', { ...request, confirmEmail: 'typo@example.com' }, originalSession)).status, 400);
    assert.equal(await emailChangeModel.countDocuments({ user: user._id }), 0);
    assert.equal((await api('users/me/email-change', 'POST', { ...request, password: 'incorrect' }, originalSession)).status, 403);
    assert.equal((await api('users/me/email-change', 'POST', { ...request, email: currentEmail, confirmEmail: currentEmail }, originalSession)).status, 400);
    assert.equal((await api('users/me/email-change', 'POST', { ...request, email: otherAddress.toUpperCase(), confirmEmail: otherAddress }, originalSession)).status, 409);
    const response = await api('users/me/email-change', 'POST', { ...request, email: newEmail.toUpperCase() }, originalSession);
    assert.equal(response.status, 200);
    const { changeToken } = await response.json();
    const current = emailChangeCodes.get('current');
    const proposed = emailChangeCodes.get('new');
    assert.equal(current.email, currentEmail);
    assert.equal(proposed.email, newEmail);
    assert.match(current.code, /^\d{6}$/);
    assert.match(proposed.code, /^\d{6}$/);
    assert.notEqual(current.code, proposed.code);
    const stored = await emailChangeModel.findOne({ user: user._id }).select('+tokenHash +currentOtpHash +newOtpHash').lean();
    assert.notEqual(stored.tokenHash, changeToken);
    assert.notEqual(stored.currentOtpHash, current.code);
    assert.notEqual(stored.newOtpHash, proposed.code);
    assert.ok(stored.expiresAt > new Date());
    assert.equal((await api('users/me/email-change', 'POST', request, originalSession)).status, 429);
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, originalSession)).json(), { name: 'Email Change User', email: currentEmail });
    const verification = { changeToken, currentCode: current.code, newCode: proposed.code };
    assert.equal((await api('users/me/email-change/verify', 'POST', verification, otherSession)).status, 400);
    const incorrectCode = (Number(proposed.code) + 1).toString().padStart(6, '0').slice(-6);
    assert.equal((await api('users/me/email-change/verify', 'POST', { ...verification, newCode: incorrectCode }, originalSession)).status, 400);
    const remainingChallenge = await emailChangeModel.findOne({ user: user._id }).lean();
    assert.ok(remainingChallenge, 'An incorrect code must not remove the pending email change');
    assert.equal(remainingChallenge.attempts, 1);
    assert.equal(remainingChallenge.expiresAt.getTime(), stored.expiresAt.getTime());
    assert.equal((await userRegisterModel.findById(user._id)).email, currentEmail);
    const confirmed = await api('users/me/email-change/verify', 'POST', verification, originalSession);
    assert.equal(confirmed.status, 200);
    assert.deepEqual(await confirmed.json(), { name: request.name, email: newEmail });
    const newSession = cookieOf(confirmed);
    assert.equal(await emailChangeModel.countDocuments({ user: user._id }), 0);
    assert.equal((await api('auth/session', 'GET', undefined, originalSession)).status, 401);
    assert.equal((await api('auth/session', 'GET', undefined, otherSession)).status, 401);
    assert.equal((await api('auth/session', 'POST', { email: currentEmail, password })).status, 401);
    assert.equal((await api('auth/session', 'POST', { email: newEmail, password })).status, 200);
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, newSession)).json(), { name: request.name, email: newEmail });
    assert.equal((await api('users/me/email-change/verify', 'POST', verification, newSession)).status, 400);
    assert.equal((await (await api('banks', 'GET', undefined, newSession)).json())[0]._id, bank._id);
    assert.equal((await (await api('transactions?page=1&limit=10&period=all', 'GET', undefined, newSession)).json()).totalCount, 1);
    assert.equal((await api('auth/password-resets/confirm', 'POST', {
        email: newEmail, resetToken: pendingReset.resetToken, otp: resetCodes.get(currentEmail), password: 'J4!ta8Wq',
    })).status, 400);
    await requestReset(newEmail.toUpperCase());
    await waitFor(() => resetCodes.has(newEmail));
});

test('expires email-change challenges, limits attempts and rejects an address taken during verification', async () => {
    const email = 'retry-current@example.com';
    const password = 'Y7!mR5q@';
    const user = await userRegisterModel.create({ name: 'Retry User', email, password: await bcrypt.hash(password, 12) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));
    const request = { name: 'Retry User', email: 'retry-new@example.com', confirmEmail: 'retry-new@example.com', password };
    async function requestCodes() {
        const response = await api('users/me/email-change', 'POST', request, cookie);
        assert.equal(response.status, 200);
        return { changeToken: (await response.json()).changeToken, currentCode: emailChangeCodes.get('current').code, newCode: emailChangeCodes.get('new').code };
    }

    const first = await requestCodes();
    assert.equal((await api('users/me/email-change', 'POST', request, cookie)).status, 429);
    const wrong = (Number(first.currentCode) + 1).toString().padStart(6, '0').slice(-6);
    for (let attempt = 0; attempt < 5; attempt++) {
        assert.equal((await api('users/me/email-change/verify', 'POST', { ...first, currentCode: wrong }, cookie)).status, 400);
    }
    assert.equal((await api('users/me/email-change/verify', 'POST', first, cookie)).status, 400);
    await emailChangeModel.updateOne({ user: user._id }, { $set: { updatedAt: new Date(Date.now() - 61_000) } }, { timestamps: false });
    const second = await requestCodes();
    assert.equal((await api('users/me/email-change/verify', 'POST', first, cookie)).status, 400);
    await emailChangeModel.updateOne({ user: user._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } }, { timestamps: false });
    assert.equal((await api('users/me/email-change/verify', 'POST', second, cookie)).status, 400);
    const third = await requestCodes();
    await userRegisterModel.create({ name: 'Another User', email: request.email, password: await bcrypt.hash(password, 12) });
    assert.equal((await api('users/me/email-change/verify', 'POST', third, cookie)).status, 409);
    assert.equal((await userRegisterModel.findById(user._id)).email, email);
    assert.equal((await api('auth/session', 'GET', undefined, cookie)).status, 200);
});

test('blocks email change on case-insensitive collisions and registration race conditions without altering either account', async () => {
    const userAEmail = 'race-usera@example.com';
    const userBEmail = 'userb@example.com';
    const passwordA = 'A9!kL4p@';
    const passwordB = 'B7!mN2q@';
    const userA = await userRegisterModel.create({ name: 'User A', email: userAEmail, password: await bcrypt.hash(passwordA, 12) });
    const userB = await userRegisterModel.create({ name: 'User B', email: userBEmail, password: await bcrypt.hash(passwordB, 12) });
    const sessionA = cookieOf(await api('auth/session', 'POST', { email: userAEmail, password: passwordA }));
    const sessionB = cookieOf(await api('auth/session', 'POST', { email: userBEmail, password: passwordB }));

    // 1. Direct case-insensitive collision on startEmailChange sends no codes and modifies neither account
    emailChangeCodes.clear();
    const collisionRes = await api('users/me/email-change', 'POST', {
        name: 'User A Renamed',
        email: 'USERB@example.com',
        confirmEmail: 'USERB@example.com',
        password: passwordA,
    }, sessionA);
    assert.equal(collisionRes.status, 409);
    assert.equal((await collisionRes.json()).Message, 'This email address is unavailable.');
    assert.equal(emailChangeCodes.size, 0);
    assert.equal(await emailChangeModel.countDocuments({ user: userA._id }), 0);
    assert.equal((await userRegisterModel.findById(userA._id)).email, userAEmail);
    assert.equal((await userRegisterModel.findById(userB._id)).email, userBEmail);
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, sessionA)).json(), { name: 'User A', email: userAEmail });
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, sessionB)).json(), { name: 'User B', email: userBEmail });

    // 2. Race condition: User A starts change to race@example.com, User B registers RACE@example.com before verify
    const raceLower = 'race@example.com';
    const raceUpper = 'RACE@example.com';
    const startRes = await api('users/me/email-change', 'POST', {
        name: 'User A Renamed',
        email: raceLower,
        confirmEmail: raceLower,
        password: passwordA,
    }, sessionA);
    assert.equal(startRes.status, 200);
    const { changeToken } = await startRes.json();
    const currentCode = emailChangeCodes.get('current').code;
    const newCode = emailChangeCodes.get('new').code;

    const regRes = await api('auth/registrations', 'POST', {
        name: 'Race Winner',
        email: raceUpper,
        password: passwordB,
    });
    assert.equal(regRes.status, 200);
    const { registrationToken } = await regRes.json();
    const regVerify = await api('auth/registrations/verify', 'POST', {
        email: raceUpper,
        registrationToken,
        otp,
    });
    assert.equal(regVerify.status, 201);

    const raceVerifyRes = await api('users/me/email-change/verify', 'POST', {
        changeToken,
        currentCode,
        newCode,
    }, sessionA);
    assert.equal(raceVerifyRes.status, 409);
    assert.match((await raceVerifyRes.json()).Message, /unavailable/i);
    assert.equal(await emailChangeModel.countDocuments({ user: userA._id }), 0);

    // User A retains original email & active session; User B can still log in with race@example.com cleanly
    assert.equal((await userRegisterModel.findById(userA._id)).email, userAEmail);
    assert.deepEqual(await (await api('auth/session', 'GET', undefined, sessionA)).json(), { name: 'User A', email: userAEmail });
    const raceLogin = await api('auth/session', 'POST', { email: raceLower, password: passwordB });
    assert.equal(raceLogin.status, 200);
    assert.deepEqual((await raceLogin.json()).user, { name: 'Race Winner', email: raceLower });

    // Clear test-accumulated IP rate-limit buckets so subsequent integration tests keep full login quota
    await rateLimitModel.deleteMany({});
});

test('password recovery delivers an expiring code and atomically replaces credentials and sessions', async () => {
    const email = 'recovery@example.com';
    const oldPassword = 'Legacy-password-19';
    const password = 'J4!ta8Wq';
    const { insertedId } = await userRegisterModel.collection.insertOne({
        name: 'Jordan Case', email, password: await bcrypt.hash(oldPassword, 10),
    });
    const firstCookie = cookieOf(await api('auth/session', 'POST', { email, password: oldPassword }));
    const secondCookie = cookieOf(await api('auth/session', 'POST', { email, password: oldPassword }));
    const unknown = await requestReset('unknown-account@example.com');

    let releaseDelivery;
    holdResetDelivery = new Promise(resolve => { releaseDelivery = resolve; });
    let first;
    try {
        first = await Promise.race([
            requestReset(email.toUpperCase()),
            delay(3000, null, { ref: false }),
        ]);
        assert.ok(first, 'A reset request must respond before SMTP completes');
        assert.equal(first.Message, unknown.Message);
        assert.equal(resetCodes.has(email), false);
    } finally {
        releaseDelivery();
        holdResetDelivery = undefined;
    }
    await waitFor(() => resetCodes.has(email));
    const code = resetCodes.get(email);
    const getReset = async () => (await userRegisterModel.findById(insertedId).select('+passwordReset').lean()).passwordReset;
    const saved = await getReset();
    assert.match(saved.otpHash, /^[a-f0-9]{64}$/);
    assert.notEqual(saved.tokenHash, first.resetToken);
    assert.equal(saved.expiresAt - saved.requestedAt, 600_000);
    assert.equal((await api('auth/password-resets', 'POST', { email })).status, 429);
    const confirm = (resetToken, otp, overrides = {}) => api('auth/password-resets/confirm', 'POST', { email, resetToken, otp, password, ...overrides });
    const wrongCode = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    assert.equal((await confirm(unknown.resetToken, code)).status, 400);
    assert.equal((await getReset()).attempts, 0);
    for (let attempt = 1; attempt <= 5; attempt++) {
        assert.equal((await confirm(first.resetToken, wrongCode)).status, 400);
        assert.equal((await getReset()).attempts, attempt);
    }
    assert.equal((await confirm(first.resetToken, code)).status, 400);
    assert.equal((await api('auth/session', 'GET', undefined, firstCookie)).status, 200);

    async function resend() {
        const cooldownId = crypto.createHmac('sha256', process.env.JWT_ENCRYPT).update(`cooldown:password-reset:${email}`).digest('hex');
        await rateLimitModel.updateOne({ _id: cooldownId }, { $set: { expiresAt: new Date(0) } });
        resetCodes.delete(email);
        const next = await requestReset(email);
        await waitFor(() => resetCodes.has(email));
        return { ...next, code: resetCodes.get(email) };
    }

    const second = await resend();
    assert.notEqual(second.code, code);
    assert.equal((await confirm(first.resetToken, code)).status, 400);
    assert.equal((await confirm(second.resetToken, code)).status, 400);
    await userRegisterModel.updateOne({ _id: insertedId }, { $set: { 'passwordReset.expiresAt': new Date(0) } });
    assert.equal((await confirm(second.resetToken, second.code)).status, 400);
    const third = await resend();
    const policyFailure = await confirm(third.resetToken, third.code, { password: 'JordanA1!' });
    assert.equal(policyFailure.status, 400);
    assert.match((await policyFailure.json()).Message, /must not contain your name/);
    assert.equal((await confirm(third.resetToken, third.code, { password: 'weak' })).status, 400);

    const confirmations = await Promise.all([confirm(third.resetToken, third.code), confirm(third.resetToken, third.code)]);
    assert.deepEqual(confirmations.map(response => response.status).sort(), [200, 400]);
    assert.equal(await getReset(), undefined);
    await waitFor(() => resetNotices.has(email));
    assert.equal((await confirm(third.resetToken, third.code)).status, 400);
    assert.equal((await api('auth/session', 'GET', undefined, firstCookie)).status, 401);
    assert.equal((await api('auth/session', 'GET', undefined, secondCookie)).status, 401);
    assert.equal((await api('auth/session', 'POST', { email, password: oldPassword })).status, 401);
    assert.equal((await api('auth/session', 'POST', { email, password })).status, 200);
});

test('statement import keeps the golden selection, protects ownership and detects exact and possible duplicates', async () => {
    const login = email => api('auth/session', 'POST', { email, password: 'S5!oX1qs' });
    for (const email of ['fixture-owner@example.com', 'fixture-other@example.com']) {
        await userRegisterModel.create({ email, password: await bcrypt.hash('S5!oX1qs', 10) });
    }
    const owner = cookieOf(await login('fixture-owner@example.com'));
    const outsider = cookieOf(await login('fixture-other@example.com'));
    const owned = await (await api('banks', 'POST', { name: 'HDFC - account 1234' }, owner)).json();
    const foreign = await (await api('banks', 'POST', { name: 'Other bank' }, outsider)).json();
    const manual = { amountDate: '2026-12-04', description: 'Bank charges', amountType: 'Debit', amount: 99 };
    assert.equal((await api('transactions', 'POST', { ...manual, bankId: owned._id }, owner)).status, 201);
    const rows = [
        { sourceRowId: 'p1-r1', amountDate: '2026-12-01', description: 'Customer payment Invoice 1042', reference: 'SYN-001', amountType: 'Credit', amount: 2500 },
        { sourceRowId: 'p1-r2', amountDate: '2026-12-02', description: 'Fuel purchase', amountType: 'Debit', amount: 450.5 },
        { sourceRowId: 'p1-r3', amountDate: '2026-12-02', description: 'Fuel purchase', amountType: 'Debit', amount: 450.5 },
        { sourceRowId: 'p2-r1', amountDate: '2026-12-03', description: 'Consulting fee', reference: 'SYN-004', amountType: 'Credit', amount: 1200 },
        { sourceRowId: 'p2-r2', reference: 'SYN-005', ...manual },
        { sourceRowId: 'p2-r3', amountDate: '2026-12-05', description: 'Refund', reference: 'SYN-006', amountType: 'Credit', amount: 300 },
    ];
    const envelope = { bankId: owned._id, statementHash: 'a'.repeat(64), parserId: 'hdfc-text', parserVersion: '1', currency: 'INR', statementFrom: '2026-12-01', statementTo: '2026-12-05' };
    const endpoint = 'transactions/imports';
    const preview = (data = { ...envelope, rows }, cookie = owner) => api(`${endpoint}/preview`, 'POST', data, cookie);
    const confirm = (data, cookie = owner) => api(endpoint, 'POST', data, cookie);
    assert.equal((await preview({ ...envelope, rows }, '')).status, 401);
    assert.equal((await preview({ ...envelope, bankId: foreign._id, rows })).status, 404);
    assert.equal((await preview({ ...envelope, rows, password: 'sample' })).status, 400);
    const invalid = await (await preview({ ...envelope, rows: [
        { ...rows[0], amount: '12' }, { ...rows[1], amount: 0 }, { ...rows[2], amount: 12.345 },
        { ...rows[3], amountDate: '2026-02-31' }, { ...rows[4], description: 'x\u0000bad' },
    ] })).json();
    assert.equal(invalid.summary.invalid, 5);
    const excessive = Array.from({ length: 1001 }, (_item, index) => ({ ...rows[0], sourceRowId: `p1-r${index + 1}` }));
    assert.equal((await preview({ ...envelope, rows: excessive })).status, 413);
    assert.equal((await preview({ ...envelope, rows, large: 'x'.repeat(3 * 1024 * 1024) })).status, 413);
    assert.equal((await api('transactions', 'POST', { ...manual, description: 'x'.repeat(17 * 1024) }, owner)).status, 413);
    const previewResponse = await preview();
    assert.equal(previewResponse.status, 200);
    assert.equal((await preview({ ...envelope, parserId: 'generic-text-statement', rows })).status, 200);
    const proposed = await previewResponse.json();
    assert.deepEqual(proposed.summary, { submitted: 6, ready: 5, possibleDuplicates: 1, alreadyImported: 0, invalid: 0, income: 4000, expenses: 1000, net: 3000 });
    const match = proposed.rows.find(row => row.status === 'possible_duplicate');
    assert.equal(match.matchCount, 1);
    const stale = await confirm({ ...envelope, requestId: crypto.randomUUID(), rows: [rows[4]] });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'IMPORT_PREVIEW_STALE');
    assert.equal(await userAmountModel.countDocuments({ bankId: owned._id }), 1);
    const request = { ...envelope, requestId: crypto.randomUUID(), rows: rows.slice(0, 4) };
    const response = await confirm(request);
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.deepEqual(result.summary, { submitted: 4, inserted: 4, alreadyImported: 0, pending: 0, failed: 0, needsReview: 0, incomeAdded: 3700, expensesAdded: 901, netAdded: 2799, from: '2026-12-01', to: '2026-12-03' });
    assert.equal((await confirm({ ...request, rows: [...request.rows].reverse() })).status, 200);
    const conflict = await confirm({ ...request, rows: [{ ...rows[0], amount: 1 }] });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, 'IMPORT_REQUEST_CONFLICT');
    const dashboard = await (await api(`transactions?page=1&limit=10&bankId=${owned._id}&from=2026-12-01&to=2026-12-05`, 'GET', undefined, owner)).json();
    assert.equal(dashboard.totalCount, 5);
    assert.equal(dashboard.CreditData[0].totalCreditAmount, 3700);
    assert.equal(dashboard.DebitData[0].totalDebitAmount, 1000);
    const remaining = await (await preview()).json();
    assert.equal(remaining.summary.alreadyImported, 4);
    assert.equal(remaining.summary.ready, 1);
    const refill = await confirm({ ...envelope, requestId: crypto.randomUUID(), rows: [rows[5]] });
    assert.equal((await refill.json()).summary.incomeAdded, 300);
    assert.equal((await (await preview()).json()).summary.alreadyImported, 5);
    const overlap = await (await preview({ ...envelope, statementHash: 'b'.repeat(64), rows })).json();
    assert.equal(overlap.summary.possibleDuplicates, 6);
    assert.equal(overlap.rows[1].matchCount, 2);

    const history = await (await api(`${endpoint}?requestId=${request.requestId}`, 'GET', undefined, owner)).json();
    assert.equal(history.totalCount, 1);
    assert.equal(history.imports[0].importId, result.importId);
    assert.equal((await api(`${endpoint}/${result.importId}`, 'GET', undefined, outsider)).status, 404);
    assert.equal((await api(`${endpoint}/${result.importId}/retry`, 'POST', {}, outsider)).status, 404);
    assert.equal((await api(`${endpoint}/${result.importId}`, 'GET', undefined, owner)).status, 200);
    const fuel = result.rows[1].transactionId;
    assert.equal((await api(`transactions/${fuel}`, 'GET', undefined, outsider)).status, 404);
    const savedFuel = await (await api(`transactions/${fuel}`, 'GET', undefined, owner)).json();
    assert.equal(savedFuel.description, 'Fuel purchase');
    assert.equal(savedFuel.importKey, undefined);
    const record = await userAmountModel.findById(fuel).lean();
    assert.equal(record.importBankId.toString(), owned._id);
    assert.equal((await api(`transactions/${fuel}`, 'PUT', { amount: 5, amountType: 'Debit', description: 'Edited fuel', amountDate: '2026-12-02', bankId: null }, owner)).status, 200);
    assert.equal((await (await preview()).json()).rows[1].status, 'already_imported');
    assert.equal((await api(`transactions/${fuel}`, 'DELETE', undefined, owner)).status, 200);
    assert.equal((await (await confirm(request)).json()).summary.inserted, 4);
    assert.equal(await userAmountModel.exists({ _id: fuel }), null);
});

test('uses scanned page locations for exact replay, nearby matches, and distinct identical payments', async () => {
    const email = 'scan-fixture@example.com';
    const password = 'G6!xC8ar';
    await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));
    const bank = await (await api('banks', 'POST', { name: 'Scan fixture bank' }, cookie)).json();
    const envelope = {
        bankId: bank._id, statementHash: 'd'.repeat(64), parserId: 'hdfc-text', parserVersion: '1', currency: 'INR',
    };
    const transaction = { amountDate: '2026-12-02', description: 'Fuel purchase', amountType: 'Debit', amount: 450.50 };
    const first = { ...transaction, sourceRowId: 'p1-r2' };
    const second = { ...transaction, sourceRowId: 'p2-o2100-980' };
    const third = { ...transaction, sourceRowId: 'p2-o2400-980' };
    const preview = rows => api('transactions/imports/preview', 'POST', { ...envelope, rows }, cookie);
    const save = rows => api('transactions/imports', 'POST', { ...envelope, requestId: crypto.randomUUID(), rows }, cookie);
    assert.equal((await preview([{ ...second, sourceRowId: 'p2-o10001-980' }])).status, 400);
    assert.equal((await save([first])).status, 201);
    assert.equal((await (await preview([second])).json()).rows[0].status, 'ready');
    assert.equal((await save([second])).status, 201);
    const shifted = { ...second, sourceRowId: 'p2-o2120-1000', amount: 450 };
    const replay = await (await preview([first, second, shifted, third])).json();
    assert.deepEqual(replay.rows.map(row => row.status), ['already_imported', 'already_imported', 'possible_duplicate', 'ready']);
    assert.equal(replay.rows[2].matchCount, 1);
    assert.equal((await save([shifted])).status, 409);
    assert.equal((await save([third])).status, 201);
    assert.equal(await userAmountModel.countDocuments({ bankId: bank._id }), 3);
});

test('accepts recovered source rows and protects a saved line across manual and OCR imports', async () => {
    const email = 'manual-source@example.com';
    const password = 'R8!pU6an';
    await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));
    const bank = await (await api('banks', 'POST', { name: 'Recovery fixture bank' }, cookie)).json();
    const envelope = {
        bankId: bank._id, statementHash: 'e'.repeat(64), parserId: 'hdfc-text', parserVersion: '1', currency: 'INR',
    };
    const manual = { sourceRowId: 'p2-m2100-950', amountDate: '2026-12-03', description: 'Consulting fee', amountType: 'Credit', amount: 1200 };
    const preview = rows => api('transactions/imports/preview', 'POST', { ...envelope, rows }, cookie);
    const confirm = (rows, requestId = crypto.randomUUID()) => api('transactions/imports', 'POST', { ...envelope, requestId, rows }, cookie);
    const overlappingOcr = { ...manual, sourceRowId: 'p2-o2120-970' };
    const distinct = { ...manual, sourceRowId: 'p2-o2550-970' };
    assert.equal((await preview([{ ...manual, sourceRowId: 'p2-m2001-20001' }])).status, 400);
    const batch = await (await preview([manual, overlappingOcr])).json();
    assert.equal(batch.rows[0].status, 'invalid');
    assert.equal((await confirm([manual, overlappingOcr])).status, 409);
    assert.equal(await userAmountModel.countDocuments({ bankId: bank._id }), 0);
    const requestId = crypto.randomUUID();
    assert.equal((await confirm([manual], requestId)).status, 201);
    assert.equal((await confirm([manual], requestId)).status, 200);
    const replay = await (await preview([manual, overlappingOcr, distinct])).json();
    assert.deepEqual(replay.rows.map(row => row.status), ['already_imported', 'possible_duplicate', 'ready']);
    assert.equal(replay.rows[1].sourceConflict, true);
    assert.equal((await confirm([{ ...overlappingOcr, allowPossibleDuplicate: true, acknowledgedMatchHash: '0'.repeat(64) }])).status, 409);
    assert.equal((await confirm([distinct])).status, 201);
    const reversed = await (await preview([{ ...manual, sourceRowId: 'p2-m2560-960' }])).json();
    assert.equal(reversed.rows[0].sourceConflict, true);
    assert.equal(await userAmountModel.countDocuments({ bankId: bank._id }), 2);
});

test('recovers a partially saved statement by retrying only unconfirmed rows', async () => {
    const { statementImportLockModel } = require('../dist/Models/StatementImportLock');
    const email = 'batch-owner@example.com';
    const password = 'Q4!jx8Da';
    await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));
    const bank = await (await api('banks', 'POST', { name: 'Bulk fixture bank' }, cookie)).json();
    const rows = Array.from({ length: 102 }, (_item, index) => ({
        sourceRowId: `p${Math.floor(index / 25) + 1}-r${index % 25 + 1}`, amountDate: '2026-12-01',
        description: `Fixture row ${index + 1}`, amount: index % 2 ? 20 : 100, amountType: index % 2 ? 'Debit' : 'Credit',
    }));
    const request = { bankId: bank._id, statementHash: 'c'.repeat(64), requestId: crypto.randomUUID(), parserId: 'generic-text-statement', parserVersion: '1', currency: 'INR', rows };
    const bulk = userAmountModel.bulkWrite;
    const renew = statementImportLockModel.updateOne;
    const warn = console.warn;
    const warnings = [];
    let calls = 0;
    let renewals = 0;
    let releaseFirst;
    let signalFirst;
    const firstEntered = new Promise(resolve => { signalFirst = resolve; });
    const holdFirst = new Promise(resolve => { releaseFirst = resolve; });
    userAmountModel.bulkWrite = async function (...args) {
        calls++;
        if (calls === 1) {
            signalFirst();
            await holdFirst;
        }
        if (calls === 2) throw Object.assign(new Error('Synthetic second-chunk write failure'), { code: 91 });
        return bulk.apply(this, args);
    };
    statementImportLockModel.updateOne = function (...args) {
        renewals++;
        return renew.apply(this, args);
    };
    console.warn = (...args) => warnings.push(args);
    try {
        const running = api('transactions/imports', 'POST', request, cookie);
        try {
            assert.equal(await Promise.race([firstEntered.then(() => true), delay(3000, false, { ref: false })]), true);
            assert.equal((await api('transactions/imports', 'POST', request, cookie)).status, 202);
            const contender = await api('transactions/imports', 'POST', { ...request, requestId: crypto.randomUUID() }, cookie);
            assert.equal(contender.status, 409);
            assert.equal((await contender.json()).code, 'IMPORT_IN_PROGRESS');
        } finally {
            releaseFirst();
        }
        const response = await running;
        assert.equal(response.status, 200);
        const partial = await response.json();
        assert.equal(partial.status, 'partial');
        assert.equal(partial.retryable, true);
        assert.equal(partial.summary.inserted, 100);
        assert.equal(partial.summary.incomeAdded, 5000);
        assert.equal(partial.summary.expensesAdded, 1000);
        assert.equal(partial.summary.netAdded, 4000);
        assert.equal(partial.summary.failed, 2);
        assert.equal(renewals, 4, 'one renewal for job creation, one per chunk, and one for final status');
        assert.deepEqual(warnings, [['Statement import bulk write failed:', {
            importId: partial.importId, chunk: 2, error: 'Error', code: 91,
        }]]);
        const path = `transactions/imports/${partial.importId}`;
        const status = await (await api(path, 'GET', undefined, cookie)).json();
        assert.equal(status.rows.find(row => row.status === 'failed').input.description, 'Fixture row 101');
        const retried = await (await api(`${path}/retry`, 'POST', {}, cookie)).json();
        assert.equal(retried.status, 'completed');
        assert.equal(retried.summary.inserted, 102);
        assert.equal(retried.summary.incomeAdded, 5100);
        assert.equal(retried.summary.expensesAdded, 1020);
        assert.equal(calls, 3);
        assert.equal((await api(`${path}/retry`, 'POST', {}, cookie)).status, 200);
        assert.equal(calls, 3);
        assert.equal(await userAmountModel.countDocuments({ bankId: bank._id }), 102);
        // Simulate shutdown after the final row results were saved but before the job was finalized.
        const { statementImportModel } = require('../dist/Models/StatementImport');
        await statementImportModel.updateOne({ _id: partial.importId }, { $set: { status: 'processing' }, $unset: { completedAt: '' } });
        const interrupted = await (await api(path, 'GET', undefined, cookie)).json();
        assert.equal(interrupted.status, 'partial');
        assert.equal(interrupted.retryable, true);
        assert.equal(interrupted.summary.inserted, 102);
        const finalized = await (await api(`${path}/retry`, 'POST', {}, cookie)).json();
        assert.equal(finalized.status, 'completed');
        assert.equal(finalized.summary.inserted, 102);
        assert.equal(calls, 3);
    } finally {
        userAmountModel.bulkWrite = bulk;
        statementImportLockModel.updateOne = renew;
        console.warn = warn;
    }
});

test('manages reusable bank statement column mappings with ownership isolation, replace, delete, and bank cleanup', async () => {
    const { bankStatementMappingModel } = require('../dist/Models/BankStatementMapping');
    const login = email => api('auth/session', 'POST', { email, password: 'P3!kV7qn' });
    for (const email of ['map-owner@example.com', 'map-other@example.com']) {
        await userRegisterModel.create({ email, password: await bcrypt.hash('P3!kV7qn', 10) });
    }
    const owner = cookieOf(await login('map-owner@example.com'));
    const outsider = cookieOf(await login('map-other@example.com'));
    const primary = await (await api('banks', 'POST', { name: 'Bank Alpha' }, owner)).json();
    const secondary = await (await api('banks', 'POST', { name: 'Bank Beta' }, owner)).json();
    const outsiderBank = await (await api('banks', 'POST', { name: 'Outsider Bank' }, outsider)).json();

    const firstPayload = {
        schemaVersion: '1',
        parserId: 'generic-text-statement',
        parserVersion: '1',
        hasHeader: true,
        columns: [
            { role: 'unknown', x: 400, right: 1500 },
            { role: 'unknown', x: 1800, right: 4500 },
            { role: 'unknown', x: 5200, right: 6600 },
            { role: 'unknown', x: 6900, right: 8300 },
            { role: 'unknown', x: 8500, right: 9600 },
        ],
        mapping: { mode: 'separate', dateOrder: 'month-first', date: 0, description: 1, debit: 2, credit: 3, balance: 4 },
    };
    const secondPayload = {
        schemaVersion: '1',
        parserId: 'generic-text-statement',
        parserVersion: '1',
        hasHeader: false,
        columns: [
            { role: 'unknown', x: 500, right: 1600 },
            { role: 'unknown', x: 2000, right: 5000 },
            { role: 'unknown', x: 5800, right: 7500 },
            { role: 'unknown', x: 7800, right: 9300 },
        ],
        mapping: { mode: 'signed', dateOrder: 'day-first', date: 0, description: 1, amount: 2, balance: 3 },
    };

    assert.equal((await api(`banks/${primary._id}/mappings`, 'GET', undefined, '')).status, 401);
    assert.equal((await api(`banks/${primary._id}/mappings`, 'GET', undefined, outsider)).status, 404);
    assert.equal((await api(`banks/${primary._id}/mappings`, 'POST', firstPayload, outsider)).status, 404);
    assert.equal((await api(`banks/${primary._id}/mappings`, 'POST', { ...firstPayload, accountNumber: '123456' }, owner)).status, 400);

    const createdOne = await api(`banks/${primary._id}/mappings`, 'POST', firstPayload, owner);
    assert.equal(createdOne.status, 201);
    const savedOne = await createdOne.json();
    assert.equal(savedOne.bankId, primary._id);
    assert.match(savedOne.signature, /^[0-9a-f]{64}$/);
    const rawDoc = await bankStatementMappingModel.findById(savedOne._id).lean();
    assert.deepEqual(Object.keys(rawDoc).sort(), [
        '__v', '_id', 'bankId', 'columns', 'createdAt', 'hasHeader', 'mapping',
        'parserId', 'parserVersion', 'schemaVersion', 'signature', 'updatedAt', 'user',
    ]);

    const createdTwo = await api(`banks/${primary._id}/mappings`, 'POST', secondPayload, owner);
    assert.equal(createdTwo.status, 201);
    const savedTwo = await createdTwo.json();
    assert.notEqual(savedTwo.signature, savedOne.signature);

    // Same structural signature upserts rather than duplicating.
    const upserted = await api(`banks/${primary._id}/mappings`, 'POST', {
        ...firstPayload,
        mapping: { ...firstPayload.mapping, dateOrder: 'day-first' },
    }, owner);
    assert.equal(upserted.status, 200);
    assert.equal((await upserted.json())._id, savedOne._id);

    // Isolation between users and banks on read, replace, and delete.
    assert.equal((await api(`banks/${primary._id}/mappings/${savedOne._id}`, 'PUT', firstPayload, outsider)).status, 404);
    assert.equal((await api(`banks/${secondary._id}/mappings/${savedOne._id}`, 'PUT', firstPayload, owner)).status, 404);
    assert.equal((await api(`banks/${outsiderBank._id}/mappings/${savedOne._id}`, 'DELETE', undefined, outsider)).status, 404);
    assert.equal((await api(`banks/${secondary._id}/mappings/${savedOne._id}`, 'DELETE', undefined, owner)).status, 404);

    // Replace mapping cleanly, including shifting positions.
    const replaced = await api(`banks/${primary._id}/mappings/${savedOne._id}`, 'PUT', {
        ...firstPayload,
        columns: firstPayload.columns.map(column => ({ ...column, x: column.x + 280, right: column.right + 280 })),
        mapping: { ...firstPayload.mapping, debit: 3, credit: 2 },
    }, owner);
    assert.equal(replaced.status, 200);
    assert.equal((await replaced.json()).mapping.debit, 3);

    const listed = await (await api(`banks/${primary._id}/mappings`, 'GET', undefined, owner)).json();
    assert.equal(listed.length, 2);
    assert.equal((await (await api(`banks/${secondary._id}/mappings`, 'GET', undefined, owner)).json()).length, 0);

    // Delete single mapping, then verify bank deletion removes any remaining mappings.
    assert.equal((await api(`banks/${primary._id}/mappings/${savedTwo._id}`, 'DELETE', undefined, owner)).status, 200);
    assert.equal(await bankStatementMappingModel.countDocuments({ bankId: primary._id }), 1);
    assert.equal((await api(`banks/${primary._id}`, 'DELETE', undefined, owner)).status, 200);
    assert.equal(await bankStatementMappingModel.countDocuments({ bankId: primary._id }), 0);
});

test('enforces bank/transaction currency matching, multi-currency imports, and grouped currency totals', async () => {
    const email = 'multi-currency@example.com';
    const password = 'M8!xR4qn';
    await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));

    const inrBank = await (await api('banks', 'POST', { name: 'INR Savings' }, cookie)).json();
    assert.equal(inrBank.currency, 'INR');
    const usdBank = await (await api('banks', 'POST', { name: 'US Bank', currency: 'USD' }, cookie)).json();
    assert.equal(usdBank.currency, 'USD');
    const jpyBank = await (await api('banks', 'POST', { name: 'Tokyo Bank', currency: 'JPY' }, cookie)).json();
    assert.equal(jpyBank.currency, 'JPY');

    // Unused bank can change currency; used bank cannot.
    const editableBank = await (await api('banks', 'POST', { name: 'Temp Bank', currency: 'EUR' }, cookie)).json();
    assert.equal((await api(`banks/${editableBank._id}`, 'PUT', { name: 'Temp Bank', currency: 'GBP' }, cookie)).status, 200);

    // Manual transactions: reject mismatched bank currency or invalid decimal exponent.
    assert.equal((await api('transactions', 'POST', {
        amount: 50, currency: 'INR', amountType: 'Credit', amountDate: '2026-02-01', bankId: usdBank._id,
    }, cookie)).status, 400);
    assert.equal((await api('transactions', 'POST', {
        amount: 50.5, amountType: 'Debit', amountDate: '2026-02-01', bankId: jpyBank._id,
    }, cookie)).status, 400);

    // Valid multi-currency manual entries using minor units and bank-derived currency.
    assert.equal((await api('transactions', 'POST', {
        amount: 10000, amountType: 'Credit', amountDate: '2026-02-01', bankId: inrBank._id, description: 'INR Deposit',
    }, cookie)).status, 201);
    assert.equal((await api('transactions', 'POST', {
        amountMinor: '15000', amountType: 'Credit', amountDate: '2026-02-02', bankId: usdBank._id, description: 'USD Deposit',
    }, cookie)).status, 201);
    assert.equal((await api('transactions', 'POST', {
        amountMinor: '2500', amountType: 'Debit', amountDate: '2026-02-02', bankId: jpyBank._id, description: 'JPY Fee',
    }, cookie)).status, 201);
    assert.equal((await api('transactions', 'POST', {
        amount: 20, currency: 'USD', amountType: 'Debit', amountDate: '2026-02-03', bankId: null, description: 'USD Card Charge',
    }, cookie)).status, 201);

    const usdRowsBeforeEdit = await (await api('transactions?page=1&limit=10&period=all&currency=USD', 'GET', undefined, cookie)).json();
    const usdDeposit = usdRowsBeforeEdit.UserAllDAta.find(row => row.bankId === usdBank._id);
    const depositUpdate = { amount: 150.25, amountType: 'Credit', amountDate: '2026-02-02', description: 'Edited USD deposit' };
    assert.equal((await api(`transactions/${usdDeposit._id}`, 'PUT', depositUpdate, cookie)).status, 200);
    const mismatchedUpdate = await api(`transactions/${usdDeposit._id}`, 'PUT', { ...depositUpdate, currency: 'INR' }, cookie);
    assert.equal(mismatchedUpdate.status, 400);
    assert.match((await mismatchedUpdate.json()).Message, /match.*USD/);
    const updatedUsd = await (await api(`transactions/${usdDeposit._id}`, 'GET', undefined, cookie)).json();
    assert.deepEqual([updatedUsd.currency, updatedUsd.bankId, updatedUsd.amountMinor, updatedUsd.description],
        ['USD', usdBank._id, '15025', 'Edited USD deposit']);

    const unassigned = usdRowsBeforeEdit.UserAllDAta.find(row => !row.bankId);
    assert.equal((await api(`transactions/${unassigned._id}`, 'PUT', {
        amount: 20.01, amountType: 'Debit', amountDate: '2026-02-03', description: 'Edited USD card charge',
    }, cookie)).status, 200);
    const updatedUnassigned = await (await api(`transactions/${unassigned._id}`, 'GET', undefined, cookie)).json();
    assert.deepEqual([updatedUnassigned.currency, updatedUnassigned.bankId, updatedUnassigned.amountMinor], ['USD', null, '2001']);

    // Changing bank currency after transactions exist is rejected.
    assert.equal((await api(`banks/${usdBank._id}`, 'PUT', { name: 'US Bank', currency: 'EUR' }, cookie)).status, 409);

    // Statement import currency mismatch check.
    const usdRows = [
        { sourceRowId: 'p1-r1', amountDate: '2026-02-05', description: 'USD Client Payment', amountType: 'Credit', amount: 1234.56 },
        { sourceRowId: 'p1-r2', amountDate: '2026-02-06', description: 'USD Wire Fee', amountType: 'Debit', amount: 34.56 },
    ];
    assert.equal((await api('transactions/imports/preview', 'POST', {
        bankId: inrBank._id, statementHash: 'f'.repeat(64), parserId: 'generic-text-statement', parserVersion: '1', currency: 'USD', rows: usdRows,
    }, cookie)).status, 409);

    const usdPreview = await api('transactions/imports/preview', 'POST', {
        bankId: usdBank._id, statementHash: 'f'.repeat(64), parserId: 'generic-text-statement', parserVersion: '1', currency: 'USD', rows: usdRows,
    }, cookie);
    assert.equal(usdPreview.status, 200);
    assert.equal((await usdPreview.json()).summaryMinor.netMinor, '120000');

    const usdConfirm = await api('transactions/imports', 'POST', {
        bankId: usdBank._id,
        statementHash: 'f'.repeat(64),
        parserId: 'generic-text-statement',
        parserVersion: '1',
        currency: 'USD',
        requestId: crypto.randomUUID(),
        rows: usdRows,
    }, cookie);
    assert.equal(usdConfirm.status, 201);
    const usdResult = await usdConfirm.json();
    assert.equal(usdResult.currency, 'USD');
    assert.equal(usdResult.summaryMinor.netAddedMinor, '120000');

    // Grouped totals separate INR, JPY, and USD cleanly.
    const summaryRes = await (await api('transactions?page=1&limit=10&month=2&year=2026', 'GET', undefined, cookie)).json();
    assert.deepEqual(summaryRes.overallCurrencyTotals.map(entry => [entry.currency, entry.creditMinor, entry.debitMinor, entry.netMinor]), [
        ['INR', '1000000', '0', '1000000'],
        ['JPY', '0', '2500', '-2500'],
        ['USD', '138481', '5457', '133024'],
    ]);

    const usdOnly = await (await api('transactions?page=1&limit=10&period=all&currency=USD', 'GET', undefined, cookie)).json();
    assert.equal(usdOnly.totalCount, 4);
    assert.deepEqual(usdOnly.currencySummaries.map(entry => entry.currency), ['USD']);
});

test('audits, resumes interrupted batch currency migrations, preserves historical replay, and rolls back cleanly', async () => {
    const {
        auditCurrencyTotals,
        migrateLegacyCurrencyData,
        rollbackCurrencyMigration,
    } = require('../dist/Service/CurrencyMigration');
    const { bankModel } = require('../dist/Models/Bank');

    const email = 'legacy-migration@example.com';
    const password = 'L7!pW9tx';
    const user = await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = cookieOf(await api('auth/session', 'POST', { email, password }));
    const bank = await (await api('banks', 'POST', { name: 'Legacy Bank' }, cookie)).json();

    const rows = [
        { sourceRowId: 'p1-r1', amountDate: '2026-01-02', description: 'Legacy credit', amountType: 'Credit', amount: 500.25 },
        { sourceRowId: 'p1-r2', amountDate: '2026-01-03', description: 'Legacy debit', amountType: 'Debit', amount: 100.25 },
        { sourceRowId: 'p1-r3', amountDate: '2026-01-04', description: 'Legacy credit with minor units', amountType: 'Credit', amount: 1.24 },
    ];
    const hash = '9'.repeat(64);
    const confirm = await api('transactions/imports', 'POST', {
        bankId: bank._id, statementHash: hash, parserId: 'hdfc-text', parserVersion: '1', currency: 'INR',
        requestId: crypto.randomUUID(), rows,
    }, cookie);
    assert.equal(confirm.status, 201);

    // Simulate an untouched legacy row and two partially migrated rows.
    await bankModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(bank._id) }, { $unset: { currency: '' } });
    const partialRowFilter = { user: user._id, importSourceRowId: 'p1-r2' };
    const minorOnlyFilter = { user: user._id, importSourceRowId: 'p1-r3' };
    await userAmountModel.collection.updateOne({ user: user._id, importSourceRowId: 'p1-r1' }, { $unset: { currency: '', amountMinor: '' } });
    await userAmountModel.collection.updateOne(partialRowFilter, { $unset: { amountMinor: '' } });
    await userAmountModel.collection.updateOne(minorOnlyFilter, { $unset: { currency: '' } });

    const beforeAudit = await auditCurrencyTotals(user._id);
    assert.equal(beforeAudit.banksMissingCurrency, 1);
    assert.equal(beforeAudit.amountsMissingFields, 3);
    assert.equal(beforeAudit.byCurrency.INR.netMinor, '40124');

    // Simulate an interrupted migration stopping after 1 batch, then resume to completion.
    const firstPass = await migrateLegacyCurrencyData({ userId: user._id, batchSize: 1, stopAfterBatches: 1 });
    assert.equal(firstPass.completed, false);
    assert.equal(firstPass.batchesProcessed, 1);

    const resumed = await migrateLegacyCurrencyData({ userId: user._id, batchSize: 1 });
    assert.equal(resumed.completed, true);
    const backfilled = await userAmountModel.collection.findOne(partialRowFilter);
    assert.deepEqual([backfilled.currency, backfilled.amountMinor, backfilled.currencyBackfilled], ['INR', '10025', true]);

    const afterAudit = await auditCurrencyTotals(user._id);
    assert.equal(afterAudit.banksMissingCurrency, 0);
    assert.equal(afterAudit.amountsMissingFields, 0);
    assert.deepEqual(afterAudit.byCurrency, beforeAudit.byCurrency);

    // Replaying the historical INR statement still recognizes all rows as already imported.
    const replay = await (await api('transactions/imports/preview', 'POST', {
        bankId: bank._id, statementHash: hash, parserId: 'hdfc-text', parserVersion: '1', currency: 'INR', rows,
    }, cookie)).json();
    assert.equal(replay.summary.alreadyImported, 3);

    // Rollback restores legacy schema state on backfilled docs while preserving totals on read.
    const rolledBack = await rollbackCurrencyMigration(user._id);
    assert.equal(rolledBack.banksRolledBack, 1);
    assert.equal(rolledBack.amountsRolledBack, 3);
    const restored = await userAmountModel.collection.findOne(partialRowFilter);
    assert.equal(restored.currency, 'INR');
    assert.equal(restored.amountMinor, undefined);
    assert.equal(restored.currencyBackfilled, undefined);
    const minorOnly = await userAmountModel.collection.findOne(minorOnlyFilter);
    assert.deepEqual([minorOnly.currency, minorOnly.amountMinor], [undefined, '124']);
    const rollbackAudit = await auditCurrencyTotals(user._id);
    assert.equal(rollbackAudit.banksMissingCurrency, 1);
    assert.equal(rollbackAudit.amountsMissingFields, 3);
    assert.deepEqual(rollbackAudit.byCurrency, beforeAudit.byCurrency);
});

test('links legacy bank names once for a user across transaction and bank requests', async () => {
    const email = 'bank-backfill@example.com';
    const password = 'X9!bR4qz';
    const user = await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = await sessionFor(user);
    const entry = await userAmountModel.create({
        user: user._id, amount: 20, amountType: 'Credit', bankName: 'Legacy Checking',
        date: '2026-02-01', amountDateMonth: 2, amountDateYear: 2026,
    });
    const distinct = userAmountModel.distinct;
    let lookups = 0;
    userAmountModel.distinct = function (...args) {
        lookups++;
        return distinct.apply(this, args);
    };
    try {
        const query = 'transactions?page=1&limit=10&period=all';
        const listed = await (await api(query, 'GET', undefined, cookie)).json();
        const rows = listed.UserAllDAta;
        assert.equal(rows[0]._id, entry._id.toString());
        assert.ok(rows[0].bankId);
        const banks = await (await api('banks', 'GET', undefined, cookie)).json();
        assert.deepEqual(banks, [{ _id: rows[0].bankId, name: 'Legacy Checking', currency: 'INR' }]);
        assert.equal((await api(`banks/${banks[0]._id}`, 'PUT', { name: 'Renamed Checking' }, cookie)).status, 200);
        assert.equal((await api(query, 'GET', undefined, cookie)).status, 200);
        assert.equal(lookups, 1);
        assert.equal((await userRegisterModel.collection.findOne({ _id: user._id })).legacyBanksLinked, true);
    } finally {
        userAmountModel.distinct = distinct;
    }
});

test('keeps aggregate and audit totals exact beyond the safe integer range', async () => {
    const email = 'exact-totals@example.com';
    const password = 'X9!bR4qz';
    const user = await userRegisterModel.create({ email, password: await bcrypt.hash(password, 10) });
    const cookie = await sessionFor(user);
    const bank = await (await api('banks', 'POST', { name: 'Kuwaiti Account', currency: 'KWD' }, cookie)).json();
    const bankId = new mongoose.Types.ObjectId(bank._id);
    const edit = { amount: 0.003, amountType: 'Debit', amountDate: '2026-04-02' };
    assert.equal((await api('transactions', 'POST', { ...edit, bankId: bank._id }, cookie)).status, 201);
    const smallDebit = await userAmountModel.findOne({ user: user._id }).lean();
    assert.equal((await api(`transactions/${smallDebit._id}`, 'PUT', edit, cookie)).status, 200);

    const count = 9_008;
    const entry = {
        user: user._id, bankId, currency: 'KWD', amountType: 'Credit',
        date: '2026-04-01', amountDateMonth: 4, amountDateYear: 2026,
    };
    await userAmountModel.collection.insertMany([
        ...Array.from({ length: count }, () => ({ ...entry, amount: 999_999_999.999, amountMinor: '999999999999' })),
        { ...entry, amount: 0.001 },
        { ...entry, amount: 0.002, amountMinor: '2', date: '2026-05-01', amountDateMonth: 5 },
    ]);
    const aprilCredit = BigInt(count) * 999_999_999_999n + 1n;
    assert.ok(aprilCredit > BigInt(Number.MAX_SAFE_INTEGER));
    const response = await api('transactions?page=1&limit=1&month=4&year=2026', 'GET', undefined, cookie);
    assert.equal(response.status, 200);
    const { currencySummaries: [filtered], overallCurrencyTotals: [overall] } = await response.json();
    assert.deepEqual([filtered.periodCreditMinor, filtered.periodDebitMinor, filtered.periodNetMinor],
        [aprilCredit.toString(), '3', (aprilCredit - 3n).toString()]);
    assert.deepEqual([overall.creditMinor, overall.debitMinor, overall.netMinor],
        [(aprilCredit + 2n).toString(), '3', (aprilCredit - 1n).toString()]);

    const { auditCurrencyTotals } = require('../dist/Service/CurrencyMigration');
    const audit = await auditCurrencyTotals(user._id);
    assert.deepEqual(audit.byCurrency.KWD, {
        creditMinor: overall.creditMinor, debitMinor: overall.debitMinor, netMinor: overall.netMinor, count: count + 3,
    });
});

test('production startup delegates index creation to the deploy command', async () => {
    const declaredName = 'import_bank_transaction_date';
    const customName = 'fixture_external_description_index';
    await userAmountModel.collection.createIndex({ description: 1 }, { name: customName });
    await userAmountModel.collection.dropIndex(declaredName);
    const execute = promisify(execFile);
    const productionEnv = { ...process.env, NODE_ENV: 'production', SYNC_INDEXES_ON_STARTUP: 'false', FRONTEND_ORIGINS: 'https://example.test' };
    await execute(process.execPath, ['-e', `
        const mongoose = require('mongoose');
        const { createApp } = require('./dist/index');
        const server = createApp().listen(0, '127.0.0.1', async () => {
            try {
                const health = await fetch('http://127.0.0.1:' + server.address().port + '/health');
                if (!health.ok) process.exitCode = 1;
            } finally {
                server.close(() => { void mongoose.disconnect(); });
            }
        });
    `], { cwd: path.resolve(__dirname, '..'), env: productionEnv, timeout: 15_000 });
    assert.ok(!(await userAmountModel.collection.indexes()).some(index => index.name === declaredName));
    const { stdout } = await execute(process.execPath, [path.resolve(__dirname, '../dist/scripts/sync-indexes.js')], {
        env: { ...productionEnv, JWT_ENCRYPT: '' }, timeout: 15_000,
    });
    assert.match(stdout, /Database indexes are ready/);
    const amountIndexes = await userAmountModel.collection.indexes();
    assert.ok(amountIndexes.some(index => index.name === declaredName));
    assert.ok(amountIndexes.some(index => index.name === customName));
    assert.ok(amountIndexes.some(index => index.unique && index.key.importKey));
    const { statementImportLockModel } = require('../dist/Models/StatementImportLock');
    assert.ok((await statementImportLockModel.collection.indexes()).some(index => index.expireAfterSeconds === 0));
});
