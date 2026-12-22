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

const { canSendOtp, sendOtp } = require('../dist/Security/otp');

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
});
