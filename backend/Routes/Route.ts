import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { startRegistration } from '../Controller/SignUp';
import { verifyRegistration } from '../Controller/CheckOtp';
import { createSession } from '../Controller/LogIn';
import { validateToken } from '../Middleware/Middleware';
import { createTransaction, deleteTransaction, listTransactions, updateTransaction } from '../Controller/AddAmount';
import { getLogs } from '../Controller/logs';
import { revokeSession } from '../Security/session';
import { MongoRateLimitStore } from '../Security/rateLimit';
import { updateProfile } from '../Controller/Profile';
import { createBank, listBanks } from '../Controller/Bank';

const route = Router();
const authLimit = (scope: string, limit: number, account = false) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new MongoRateLimitStore(scope),
    ...(account ? { keyGenerator: req => typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ipKeyGenerator(req.ip ?? 'unknown') } : {}),
    message: { Message: 'Too many requests. Please try again later.' },
});

route.post('/auth/registrations', authLimit('register-ip', 10), authLimit('register-account', 5, true), startRegistration);
route.post('/auth/registrations/verify', authLimit('otp-ip', 30), verifyRegistration);
route.route('/auth/session')
    .post(authLimit('login-ip', 20), authLimit('login-account', 10, true), createSession)
    .get(validateToken, (_req, res) => { res.json({ name: res.locals.userName, email: res.locals.userEmail }); })
    .delete(async (req, res) => {
        await revokeSession(req, res);
        res.json({ Message: 'Logged out.' });
    });

route.get('/admin/logs', validateToken, getLogs);
route.put('/users/me', validateToken, updateProfile);
route.route('/banks')
    .get(validateToken, listBanks)
    .post(validateToken, createBank);
route.route('/transactions')
    .get(validateToken, listTransactions)
    .post(validateToken, createTransaction);
route.route('/transactions/:id')
    .put(validateToken, updateTransaction)
    .delete(validateToken, deleteTransaction);

export default route;
