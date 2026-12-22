import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { setSession } from '../Security/session';
import { validateLogin } from '../Validation/SignUpValidation';

// A valid bcrypt hash keeps unknown-user login attempts on a similar code path.
const dummyHash = bcrypt.hashSync('unused-login-placeholder', 12);

export async function createSession(req: Request, res: Response): Promise<void> {
    const { error, value } = validateLogin(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }

    const user = await userRegisterModel.findOne({ email: value.email }).collation(emailCollation).select('+password');
    const validPassword = await bcrypt.compare(value.password, user?.password ?? dummyHash);
    // Existing accounts used cost-10 bcrypt hashes before the password byte limit was enforced.
    const legacyLongPassword = user && validPassword && bcrypt.getRounds(user.password) === 10;
    if (!user || !validPassword || (Buffer.byteLength(value.password, 'utf8') > 72 && !legacyLongPassword)) {
        res.status(401).json({ Message: 'Invalid email or password.' });
        return;
    }
    await setSession(req, res, user._id.toString());
    res.json({ Message: 'Success', user: { name: user.name ?? '', email: user.email } });
}
