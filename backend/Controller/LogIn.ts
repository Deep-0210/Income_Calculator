import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { verifyPassword } from '../Security/password';
import { setSession } from '../Security/session';
import { parseInput } from '../Utils/http';
import { validateLogin } from '../Validation/SignUpValidation';

// Keeps unknown-email login attempts on a similar bcrypt timing path.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('unused-login-placeholder', 12);

export async function createSession(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateLogin, req.body, res);
    if (!body) return;

    const user = await userRegisterModel
        .findOne({ email: body.email })
        .collation(emailCollation)
        .select('+password +sessionVersion');

    const isValidPassword = await verifyPassword(body.password, user?.password ?? DUMMY_PASSWORD_HASH);
    if (!user || !isValidPassword) {
        res.status(401).json({ Message: 'Invalid email or password.' });
        return;
    }

    await setSession(req, res, user._id.toString(), user.sessionVersion);
    res.json({
        Message: 'Success',
        user: { name: user.name ?? '', email: user.email },
    });
}
