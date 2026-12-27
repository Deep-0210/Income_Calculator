import { Router } from 'express';
import { ipKeyGenerator, Options, rateLimit } from 'express-rate-limit';
import { validateToken } from '../Middleware/Middleware';
import { revokeSession } from '../Security/session';
import { MongoRateLimitStore } from '../Security/rateLimit';
import { resendRegistration, startRegistration } from '../Controller/SignUp';
import { verifyRegistration } from '../Controller/CheckOtp';
import { createSession } from '../Controller/LogIn';
import { updateProfile } from '../Controller/Profile';
import { confirmEmailChange, startEmailChange } from '../Controller/EmailChange';
import { confirmPasswordReset, startPasswordReset } from '../Controller/PasswordReset';
import { getLogs } from '../Controller/logs';
import { createBank, deleteBank, listBanks, updateBank } from '../Controller/Bank';
import { deleteBankMapping, listBankMappings, replaceBankMapping, saveBankMapping } from '../Controller/BankMapping';
import { createTransaction, deleteTransaction, getTransaction, listTransactions, updateTransaction } from '../Controller/AddAmount';
import {
    confirmStatementImport,
    getStatementImport,
    listStatementImports,
    previewStatementImport,
    retryStatementImport,
} from '../Controller/StatementImport';

const route = Router();
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

function createRateLimiter(
    scope: string,
    limit: number,
    keyGenerator?: Options['keyGenerator'],
    code?: string,
) {
    return rateLimit({
        windowMs: RATE_LIMIT_WINDOW_MS,
        limit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        store: new MongoRateLimitStore(scope),
        ...(keyGenerator ? { keyGenerator } : {}),
        message: {
            Message: 'Too many requests. Please try again later.',
            ...(code && { code }),
        },
    });
}

// Rate-limit keys: either normalized email from request body, or authenticated user ID.
const emailKey: Options['keyGenerator'] = req => (
    typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase().slice(0, 254)
        : ipKeyGenerator(req.ip ?? 'unknown')
);
const userIdKey: Options['keyGenerator'] = (_req, res) => String(res.locals.userId);

const importPreviewLimit = createRateLimiter('import-preview-user', 150, userIdKey, 'IMPORT_RATE_LIMIT');
const importSaveLimit = createRateLimiter('import-save-user', 10, userIdKey, 'IMPORT_RATE_LIMIT');

// --- Authentication & Registration ---
route.post('/auth/registrations', createRateLimiter('register-ip', 10), createRateLimiter('register-account', 5, emailKey), startRegistration);
route.post('/auth/registrations/resend', createRateLimiter('register-resend-ip', 10), createRateLimiter('register-resend-account', 5, emailKey), resendRegistration);
route.post('/auth/registrations/verify', createRateLimiter('otp-ip', 30), verifyRegistration);

route.post('/auth/password-resets', createRateLimiter('reset-request-ip', 15), createRateLimiter('reset-request-account', 5, emailKey), startPasswordReset);
route.post('/auth/password-resets/confirm', createRateLimiter('reset-confirm-ip', 30), createRateLimiter('reset-confirm-account', 20, emailKey), confirmPasswordReset);

route.route('/auth/session')
    .post(createRateLimiter('login-ip', 20), createRateLimiter('login-account', 10, emailKey), createSession)
    .get(validateToken, (_req, res) => {
        res.json({ name: res.locals.userName, email: res.locals.userEmail });
    })
    .delete(async (req, res) => {
        await revokeSession(req, res);
        res.json({ Message: 'Logged out.' });
    });

// --- Profile & Admin ---
route.get('/admin/logs', validateToken, getLogs);
route.put('/users/me', validateToken, updateProfile);
route.post('/users/me/email-change', validateToken, createRateLimiter('email-change-ip', 15), createRateLimiter('email-change-user', 5, userIdKey), startEmailChange);
route.post('/users/me/email-change/verify', validateToken, createRateLimiter('email-change-verify-ip', 30), createRateLimiter('email-change-verify-user', 15, userIdKey), confirmEmailChange);

// --- Banks ---
route.route('/banks')
    .get(validateToken, listBanks)
    .post(validateToken, createBank);
route.route('/banks/:id')
    .put(validateToken, updateBank)
    .delete(validateToken, deleteBank);
route.route('/banks/:id/mappings')
    .get(validateToken, listBankMappings)
    .post(validateToken, saveBankMapping);
route.route('/banks/:id/mappings/:mappingId')
    .put(validateToken, replaceBankMapping)
    .delete(validateToken, deleteBankMapping);

// --- Statement Imports ---
route.post('/transactions/imports/preview', validateToken, importPreviewLimit, previewStatementImport);
route.route('/transactions/imports')
    .get(validateToken, listStatementImports)
    .post(validateToken, importSaveLimit, confirmStatementImport);
route.get('/transactions/imports/:importId', validateToken, getStatementImport);
route.post('/transactions/imports/:importId/retry', validateToken, importSaveLimit, retryStatementImport);

// --- Transactions ---
route.route('/transactions')
    .get(validateToken, listTransactions)
    .post(validateToken, createTransaction);
route.route('/transactions/:id')
    .get(validateToken, getTransaction)
    .put(validateToken, updateTransaction)
    .delete(validateToken, deleteTransaction);

export default route;
