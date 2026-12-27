import { NextFunction, Request, Response } from 'express';
import { userRegisterModel } from '../Models/UserRegister';
import { sessionModel } from '../Models/Session';
import { clearSession, getSession, sessionVersionFilter } from '../Security/session';

export async function validateToken(req: Request, res: Response, next: NextFunction): Promise<void> {
    const session = getSession(req);
    const user = session ? await userRegisterModel.findById(session.userId).select('email name sessionVersion legacyBanksLinked').lean() : null;
    const version = user?.sessionVersion ?? 0;
    const active = user && session && await sessionModel.exists({
        _id: session.sessionId,
        user: session.userId,
        expiresAt: { $gt: new Date() },
        ...sessionVersionFilter(version, 'version'),
    });
    if (!user || !session || !active) {
        clearSession(res);
        res.status(401).json({ Message: 'Unauthorized Access', ...(res.locals.statementImportRequest && { code: 'IMPORT_SESSION_REQUIRED' }) });
        return;
    }
    res.locals.userId = user._id;
    res.locals.userEmail = user.email;
    res.locals.userName = user.name ?? '';
    res.locals.sessionId = session.sessionId;
    res.locals.sessionVersion = version;
    res.locals.legacyBanksLinked = user.legacyBanksLinked === true;
    next();
}
