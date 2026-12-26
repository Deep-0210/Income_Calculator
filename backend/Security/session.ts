import { Request, Response, CookieOptions } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../Config/config';
import { sessionModel } from '../Models/Session';

const SESSION_DURATION_SECONDS = 60 * 60;
const sessionCookie = config.production ? '__Host-income_session' : 'income_session';
const cookieOptions: CookieOptions = {
	httpOnly: true,
	secure: config.production,
	sameSite: config.sameSite,
	path: '/',
};
const tokenOptions = { issuer: 'income-calculator', audience: 'income-calculator-web' };
const objectIdPattern = /^[a-f0-9]{24}$/i;

export function sessionVersionFilter(version: number, field = 'sessionVersion') {
	return version === 0 ? { $or: [{ [field]: 0 }, { [field]: { $exists: false } }] } : { [field]: version };
}

export function getSession(req: Request): { userId: string; sessionId: string } | undefined {
	const token: unknown = req.cookies?.[sessionCookie];
	if (typeof token !== 'string') return undefined;
	try {
		const payload = jwt.verify(token, config.jwtSecret, { ...tokenOptions, algorithms: ['HS256'] });
		if (typeof payload === 'object' && typeof payload.sub === 'string' && objectIdPattern.test(payload.sub)
			&& typeof payload.jti === 'string' && objectIdPattern.test(payload.jti) && typeof payload.exp === 'number') {
			return { userId: payload.sub, sessionId: payload.jti };
		}
	} catch {
		return undefined;
	}
	return undefined;
}

export async function setSession(req: Request, res: Response, userId: string, version = 0): Promise<void> {
	const previous = getSession(req);
	if (previous) await sessionModel.deleteOne({ _id: previous.sessionId, user: previous.userId });
	const expiresAt = new Date(Date.now() + SESSION_DURATION_SECONDS * 1000);
	const session = await sessionModel.create({ user: userId, expiresAt, version });
	const token = jwt.sign({}, config.jwtSecret, {
		...tokenOptions,
		algorithm: 'HS256',
		subject: userId,
		jwtid: session._id.toString(),
		expiresIn: SESSION_DURATION_SECONDS,
	});
	res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: SESSION_DURATION_SECONDS * 1000 });
}

export function clearSession(res: Response): void {
	res.clearCookie(sessionCookie, cookieOptions);
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
	const session = getSession(req);
	if (session) await sessionModel.deleteOne({ _id: session.sessionId, user: session.userId });
	clearSession(res);
}
