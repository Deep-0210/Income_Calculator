import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../Config/config';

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

export function hashOtp(email: string, otp: string): string {
    return createHmac('sha256', config.jwtSecret).update(`registration-otp:${email}:${otp}`).digest('hex');
}

export function matchesOtp(email: string, otp: string, expectedHash: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
    return timingSafeEqual(Buffer.from(hashOtp(email, otp), 'hex'), Buffer.from(expectedHash, 'hex'));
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
        auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    });
}

export async function sendOtp(email: string, otp: string): Promise<void> {
    const transport = createOtpTransport();
    await transport.sendMail({
        from: config.emailFrom,
        to: email,
        subject: config.emailSubject,
        text: `Your registration code is ${otp}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
    });
}
