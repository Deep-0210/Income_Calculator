const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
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
let userRegisterModel;
let userOtpModel;
let userAmountModel;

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
    otpUtil.sendOtp = async (_email, code) => { otp = code; };
    ({ userRegisterModel } = require('../dist/Models/UserRegister'));
    ({ userOtpModel } = require('../dist/Models/UserRegisterOtp'));
    ({ userAmountModel } = require('../dist/Models/Amount'));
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

test('registration, login, user-isolated CRUD, totals, pagination and logout with real MongoDB', async () => {
    const firstEmail = 'first@example.com';
    const password = 'a'.repeat(72);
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
    const verified = await api('auth/registrations/verify', 'POST', { email: firstEmail, registrationToken, otp });
    assert.equal(verified.status, 201);
    assert.deepEqual((await verified.json()).user, { name: 'First User', email: firstEmail });
    assert.equal(await userOtpModel.countDocuments({ email: firstEmail }), 0);
    const firstCookie = cookieOf(verified);
    assert.equal((await api('auth/session', 'POST', { email: firstEmail, password: password + 'extra' })).status, 401);
    assert.equal((await api('auth/registrations/verify', 'POST', { email: firstEmail, registrationToken, otp })).status, 400);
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

    const amount = { amount: 100.25, amountType: 'Credit', description: 'Salary', amountDate: '2026-01-01' };
    assert.equal((await api('transactions', 'POST', { ...amount, bankName: 'SBI' }, firstCookie)).status, 400);
    assert.equal((await api('transactions', 'POST', { ...amount, bankId: otherBank._id }, firstCookie)).status, 400);
    assert.equal((await api('transactions', 'POST', amount, firstCookie)).status, 201);
    // Simulate a historical record with only its previous free-text bank name.
    await userAmountModel.collection.updateOne({ description: 'Salary', amount: 100.25 }, { $set: { bankName: 'Axis' }, $unset: { bankId: '' } });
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
    assert.equal((await api('auth/session', 'DELETE', undefined, firstCookie)).status, 200);
    assert.equal((await api('auth/session', 'GET', undefined, firstCookie)).status, 401);
    assert.equal((await api('auth/session', 'GET', undefined, secondCookie)).status, 200);
});
