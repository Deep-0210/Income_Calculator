import { NextFunction, Request, Response } from 'express';
import { userRegisterModel } from '../Models/UserRegister';
import { sessionModel } from '../Models/Session';
import { clearSession, getSession } from '../Security/session';

export async function validateToken(req: Request, res: Response, next: NextFunction): Promise<void> {
    const session = getSession(req);
    const user = session ? await userRegisterModel.findById(session.userId).select('email name sessionVersion').lean() : null;
    const version = user?.sessionVersion ?? 0;
    const active = user && session && await sessionModel.exists({
        _id: session.sessionId,
        user: session.userId,
        expiresAt: { $gt: new Date() },
        ...(version === 0 ? { $or: [{ version: 0 }, { version: { $exists: false } }] } : { version }),
    });
    if (!user || !session || !active) {
        clearSession(res);
        res.status(401).json({ Message: 'Unauthorized Access' });
        return;
    }
    res.locals.userId = user._id;
    res.locals.userEmail = user.email;
    res.locals.userName = user.name ?? '';
    res.locals.sessionId = session.sessionId;
    next();
}
