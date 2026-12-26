import { Router } from 'express';
import { ipKeyGenerator, Options, rateLimit } from 'express-rate-limit';
import { resendRegistration, startRegistration } from '../Controller/SignUp';
import { verifyRegistration } from '../Controller/CheckOtp';
import { createSession } from '../Controller/LogIn';
import { validateToken } from '../Middleware/Middleware';
import { createTransaction, deleteTransaction, listTransactions, updateTransaction } from '../Controller/AddAmount';
import { getLogs } from '../Controller/logs';
import { revokeSession } from '../Security/session';
import { MongoRateLimitStore } from '../Security/rateLimit';
import { updateProfile } from '../Controller/Profile';
import { createBank, listBanks } from '../Controller/Bank';
import { confirmEmailChange, startEmailChange } from '../Controller/EmailChange';
import { confirmPasswordReset, startPasswordReset } from '../Controller/PasswordReset';
import { confirmStatementImport, getStatementImport, listStatementImports, previewStatementImport, retryStatementImport } from '../Controller/StatementImport';

const route = Router();
const authLimit = (scope: string, limit: number, keyGenerator?: Options['keyGenerator'], code?: string) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new MongoRateLimitStore(scope),
    ...(keyGenerator ? { keyGenerator } : {}),
    message: { Message: 'Too many requests. Please try again later.', ...(code && { code }) },
});

const accountKey: Options['keyGenerator'] = req => typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ipKeyGenerator(req.ip ?? 'unknown');
const userKey: Options['keyGenerator'] = (_req, res) => String(res.locals.userId);
const importSaveLimit = authLimit('import-save-user', 10, userKey, 'IMPORT_RATE_LIMIT');

route.post('/auth/registrations', authLimit('register-ip', 10), authLimit('register-account', 5, accountKey), startRegistration);
route.post('/auth/registrations/resend', authLimit('register-resend-ip', 10), authLimit('register-resend-account', 5, accountKey), resendRegistration);
route.post('/auth/registrations/verify', authLimit('otp-ip', 30), verifyRegistration);
route.post('/auth/password-resets', authLimit('reset-request-ip', 15), authLimit('reset-request-account', 5, accountKey), startPasswordReset);
route.post('/auth/password-resets/confirm', authLimit('reset-confirm-ip', 30), authLimit('reset-confirm-account', 20, accountKey), confirmPasswordReset);
route.route('/auth/session')
    .post(authLimit('login-ip', 20), authLimit('login-account', 10, accountKey), createSession)
    .get(validateToken, (_req, res) => { res.json({ name: res.locals.userName, email: res.locals.userEmail }); })
    .delete(async (req, res) => {
        await revokeSession(req, res);
        res.json({ Message: 'Logged out.' });
    });

route.get('/admin/logs', validateToken, getLogs);
route.put('/users/me', validateToken, updateProfile);
route.post('/users/me/email-change', validateToken, authLimit('email-change-ip', 15), authLimit('email-change-user', 5, userKey), startEmailChange);
route.post('/users/me/email-change/verify', validateToken, authLimit('email-change-verify-ip', 30), authLimit('email-change-verify-user', 15, userKey), confirmEmailChange);
route.route('/banks')
    .get(validateToken, listBanks)
    .post(validateToken, createBank);
route.post('/transactions/imports/preview', validateToken, authLimit('import-preview-user', 30, userKey, 'IMPORT_RATE_LIMIT'), previewStatementImport);
route.route('/transactions/imports')
    .get(validateToken, listStatementImports)
    .post(validateToken, importSaveLimit, confirmStatementImport);
route.get('/transactions/imports/:importId', validateToken, getStatementImport);
route.post('/transactions/imports/:importId/retry', validateToken, importSaveLimit, retryStatementImport);
route.route('/transactions')
    .get(validateToken, listTransactions)
    .post(validateToken, createTransaction);
route.route('/transactions/:id')
    .put(validateToken, updateTransaction)
    .delete(validateToken, deleteTransaction);

export default route;
