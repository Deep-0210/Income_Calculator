import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { checkUser } from '../Controller/SignUp';
import { checkUserOtp } from '../Controller/CheckOtp';
import { userLogIn } from '../Controller/LogIn';
import { validateToken } from '../Middleware/Middleware';
import { addAmount, deleteUserData, getAddedData, updateUserData } from '../Controller/AddAmount';
import { getLogs } from '../Controller/logs';
import { revokeSession } from '../Security/session';
import { MongoRateLimitStore } from '../Security/rateLimit';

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

route.post('/checkRegisterUser', authLimit('register-ip', 10), authLimit('register-account', 5, true), checkUser);
route.post('/checkUserOtp', authLimit('otp-ip', 30), checkUserOtp);
route.post('/userLogIn', authLimit('login-ip', 20), authLimit('login-account', 10, true), userLogIn);
route.post('/logout', async (req, res) => {
    await revokeSession(req, res);
    res.json({ Message: 'Logged out.' });
});

route.use(validateToken);
route.get('/session', (_req, res) => { res.json({ email: res.locals.userEmail }); });
route.get('/logs', getLogs);
route.post('/addAmount', addAmount);
route.get('/getAllData', getAddedData);
route.put('/updateUserData', updateUserData);
route.delete('/deleteUserData', deleteUserData);

export default route;
