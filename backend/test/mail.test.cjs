const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const nodemailer = require('nodemailer');

process.env.NODE_ENV = 'test';
process.env.JWT_ENCRYPT = randomBytes(48).toString('hex');
process.env.MONGO_CONNECT_URL = 'mongodb://127.0.0.1:27017';
process.env.FRONTEND_ORIGINS = 'http://localhost:3004';
process.env.SMTP_URL = '';
process.env.EMAIL_FROM = 'unused@example.com';
process.env.Mail_Email = 'sender@gmail.com';
process.env.Mail_Secret = 'abcd efgh ijkl mnop';
process.env.Mail_Subject = 'Verify your registration';

const { canSendOtp, sendOtp, sendEmailChangeCode, sendPasswordResetCode, sendPasswordResetNotice } = require('../dist/Security/otp');

test('sends registration codes through Gmail using the configured account and subject', async t => {
    const send = t.mock.fn(async () => {});
    const createTransport = t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: send }));

    assert.equal(canSendOtp(), true);
    await sendOtp('recipient@example.com', '012345');

    assert.equal(createTransport.mock.callCount(), 1);
    const [options] = createTransport.mock.calls[0].arguments;
    assert.equal(options.host, 'smtp.gmail.com');
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    assert.equal(options.requireTLS, true);
    assert.deepEqual(options.auth, { user: 'sender@gmail.com', pass: 'abcdefghijklmnop' });
    assert.equal(send.mock.callCount(), 1);
    const [message] = send.mock.calls[0].arguments;
    assert.equal(message.from, 'sender@gmail.com');
    assert.equal(message.to, 'recipient@example.com');
    assert.equal(message.subject, 'Verify your registration');
    assert.match(message.text, /012345/);
    assert.match(message.text, /expires in 10 minutes/);
    assert.match(message.html, /Income Calculator/);
    assert.match(message.html, /Verify your email/);
    assert.match(message.html, />012345</);
    assert.match(message.html, /Expires in 10 minutes/);
    assert.match(message.html, /Never share your verification code/);
    await assert.rejects(sendOtp('recipient@example.com', '<bad-code>'), /Invalid registration code/);
    assert.equal(send.mock.callCount(), 1);
});

test('sends distinct email-change verification templates to each address', async t => {
    const send = t.mock.fn(async () => {});
    t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: send }));
    await sendEmailChangeCode('old@example.com', '012345', 'current');
    await sendEmailChangeCode('new@example.com', '654321', 'new');
    const [current, proposed] = send.mock.calls.map(call => call.arguments[0]);
    assert.equal(current.to, 'old@example.com');
    assert.equal(proposed.to, 'new@example.com');
    assert.match(current.subject, /Confirm your email change/);
    assert.match(proposed.subject, /Verify your new email/);
    assert.match(current.html, />012345</);
    assert.match(proposed.html, />654321</);
    assert.match(current.text, /only if you initiated the change/);
    assert.match(proposed.text, /confirm that you own the new email address/);
});

test('sends a branded reset code and a separate password-change notice', async t => {
    const send = t.mock.fn(async () => {});
    t.mock.method(nodemailer, 'createTransport', () => ({ sendMail: send }));
    const recipient = 'recovery@example.com';
    await sendPasswordResetCode(recipient, '012345');
    await sendPasswordResetNotice(recipient);
    const [code, notice] = send.mock.calls.map(call => call.arguments[0]);
    assert.equal(code.to, recipient);
    assert.equal(code.subject, 'Income Calculator | Reset your password');
    assert.match(code.text, /012345/);
    assert.match(code.html, /Expires in 10 minutes/);
    assert.equal(notice.to, recipient);
    assert.equal(notice.subject, 'Income Calculator | Your password was changed');
    assert.match(notice.text, /existing sessions were signed out/);
    assert.doesNotMatch(notice.text, /012345/);
});
