import { NextFunction, Request, Response } from 'express';
import { userRegisterModel } from '../Models/UserRegister';
import { sessionModel } from '../Models/Session';
import { clearSession, getSession } from '../Security/session';

export async function validateToken(req: Request, res: Response, next: NextFunction): Promise<void> {
    const session = getSession(req);
    const active = session && await sessionModel.exists({ _id: session.sessionId, user: session.userId, expiresAt: { $gt: new Date() } });
    const user = active && session ? await userRegisterModel.findById(session.userId).select('email name').lean() : null;
    if (!user) {
        clearSession(res);
        res.status(401).json({ Message: 'Unauthorized Access' });
        return;
    }
    res.locals.userId = user._id;
    res.locals.userEmail = user.email;
    res.locals.userName = user.name ?? '';
    next();
}
