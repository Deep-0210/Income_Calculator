import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../Config/config';
import { emailChangeOtpEmail, passwordResetOtpEmail, registrationOtpEmail } from '../Email/registrationOtp';

export const OTP_LIFETIME_MS = 10 * 60 * 1000;
export const OTP_RESEND_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export function generateOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function generateRegistrationToken(): string {
    return randomBytes(32).toString('hex');
}

export function hashRegistrationToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

export function hashOtp(email: string, otp: string, purpose = 'registration-otp'): string {
    return createHmac('sha256', config.jwtSecret).update(`${purpose}:${email}:${otp}`).digest('hex');
}

export function matchesOtp(email: string, otp: string, expectedHash: string, purpose = 'registration-otp'): boolean {
    if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
    const actual = Buffer.from(hashOtp(email, otp, purpose), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return timingSafeEqual(actual, expected);
}

export function canSendOtp(): boolean {
    return Boolean(config.emailFrom && (config.smtpUrl || config.gmailAppPassword));
}

export function createOtpTransport() {
    if (!config.emailFrom) throw new Error('SMTP is not configured');

    const transportOptions = {
        requireTLS: true,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
        disableFileAccess: true,
        disableUrlAccess: true,
    };

    if (!config.smtpUrl) {
        if (!config.gmailAppPassword) throw new Error('Gmail app password is not configured');
        return nodemailer.createTransport({
            ...transportOptions,
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: { user: config.emailFrom, pass: config.gmailAppPassword },
        });
    }

    const url = new URL(config.smtpUrl);
    if (!['smtp:', 'smtps:'].includes(url.protocol)) throw new Error('Invalid SMTP protocol');

    return nodemailer.createTransport({
        ...transportOptions,
        host: url.hostname,
        port: Number(url.port || (url.protocol === 'smtps:' ? 465 : 587)),
        secure: url.protocol === 'smtps:',
        auth: url.username
            ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) }
            : undefined,
    });
}

async function sendEmail(to: string, subject: string, body: { text: string; html?: string }): Promise<void> {
    await createOtpTransport().sendMail({
        from: config.emailFrom,
        to,
        subject,
        ...body,
    });
}

const otpLifetimeMinutes = () => OTP_LIFETIME_MS / 60_000;

export async function sendOtp(email: string, otp: string): Promise<void> {
    await sendEmail(email, config.emailSubject, registrationOtpEmail(otp, otpLifetimeMinutes()));
}

export async function sendEmailChangeCode(email: string, otp: string, destination: 'current' | 'new'): Promise<void> {
    const subject = destination === 'current'
        ? 'Income Calculator | Confirm your email change'
        : 'Income Calculator | Verify your new email';
    await sendEmail(email, subject, emailChangeOtpEmail(otp, otpLifetimeMinutes(), destination));
}

export async function sendPasswordResetCode(email: string, otp: string): Promise<void> {
    await sendEmail(email, 'Income Calculator | Reset your password', passwordResetOtpEmail(otp, otpLifetimeMinutes()));
}

export async function sendPasswordResetNotice(email: string): Promise<void> {
    await sendEmail(email, 'Income Calculator | Your password was changed', {
        text: 'Your Income Calculator password was changed and your existing sessions were signed out. If you did not make this change, secure your email account and use Forgot password to reset your password again.',
    });
}
