import 'dotenv/config';

const jwtSecret = process.env.JWT_ENCRYPT;
if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new Error('JWT_ENCRYPT must contain at least 32 bytes. Generate a random secret for each environment.');
}

const mongoUrl = process.env.MONGO_CONNECT_URL;
if (!mongoUrl) {
    throw new Error('MONGO_CONNECT_URL must be configured.');
}

const production = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
const port = Number(process.env.PORT ?? 3010);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
}

const frontendOrigins = (process.env.FRONTEND_ORIGINS ?? 'http://localhost:3004,http://127.0.0.1:3004,http://localhost:3010')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
for (const origin of frontendOrigins) {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || (production && url.protocol !== 'https:')) {
        throw new Error('FRONTEND_ORIGINS must contain exact allowed origins (HTTPS in production).');
    }
}

const sameSite = process.env.SESSION_COOKIE_SAME_SITE ?? 'lax';
if (sameSite !== 'lax' && sameSite !== 'strict' && sameSite !== 'none') {
    throw new Error('SESSION_COOKIE_SAME_SITE must be lax, strict or none.');
}
if (sameSite === 'none' && !production) {
    throw new Error('Cross-site session cookies require HTTPS.');
}

const trustProxy = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.VERCEL === '1' ? 1 : 0));
if (!Number.isInteger(trustProxy) || trustProxy < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
}

const smtpUrl = process.env.SMTP_URL?.trim();
// Gmail uses the authenticated mailbox as its sender address.
const emailFrom = smtpUrl ? process.env.EMAIL_FROM?.trim() : process.env.Mail_Email?.trim();

export const config = {
    jwtSecret,
    mongoUrl,
    production,
    syncIndexesOnStartup: !production || process.env.SYNC_INDEXES_ON_STARTUP === 'true',
    port,
    frontendOrigins,
    sameSite: sameSite as 'lax' | 'strict' | 'none',
    trustProxy,
    smtpUrl,
    emailFrom,
    gmailAppPassword: process.env.Mail_Secret?.replace(/\s/g, ''),
    emailSubject: process.env.Mail_Subject?.trim() || 'Income Calculator | Your verification code',
    adminEmail: process.env.ADMIN_EMAIL?.trim().toLowerCase(),
};
