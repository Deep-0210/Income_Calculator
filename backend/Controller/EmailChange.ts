import { Request, Response } from 'express';
import { emailChangeModel } from '../Models/EmailChange';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import {
    canSendOtp,
    generateOtp,
    generateRegistrationToken,
    hashOtp,
    hashRegistrationToken,
    matchesOtp,
    OTP_LIFETIME_MS,
    OTP_MAX_ATTEMPTS,
    OTP_RESEND_MS,
    sendEmailChangeCode,
} from '../Security/otp';
import { verifyPassword } from '../Security/password';
import { sessionVersionFilter, setSession } from '../Security/session';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { validateEmailChange, validateEmailChangeVerification } from '../Validation/SignUpValidation';

const INVALID_CODE_MSG = 'Invalid or expired verification codes. Check both codes or request new ones.';

export async function startEmailChange(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateEmailChange, req.body, res);
    if (!body) return;

    const user = await userRegisterModel.findById(res.locals.userId).select('+password');
    if (!user || !await verifyPassword(body.password, user.password)) {
        res.status(403).json({ Message: 'Incorrect current password.' });
        return;
    }

    if (body.email === user.email.toLowerCase()) {
        res.status(400).json({ Message: 'Enter a different email address.' });
        return;
    }

    if (await userRegisterModel.exists({ email: body.email }).collation(emailCollation)) {
        res.status(409).json({ Message: 'This email address is unavailable.' });
        return;
    }

    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Verification email is temporarily unavailable.' });
        return;
    }

    const changeToken = generateRegistrationToken();
    const tokenHash = hashRegistrationToken(changeToken);
    const currentCode = generateOtp();
    let newCode = generateOtp();
    while (newCode === currentCode) {
        newCode = generateOtp();
    }

    const now = new Date();
    const currentOtpHash = hashOtp(user.email, currentCode, `email-change-current:${tokenHash}`);
    const newOtpHash = hashOtp(body.email, newCode, `email-change-new:${tokenHash}`);

    try {
        await emailChangeModel.findOneAndUpdate(
            {
                user: user._id,
                $or: [
                    { updatedAt: { $lte: new Date(now.getTime() - OTP_RESEND_MS) } },
                    { expiresAt: { $lte: now } },
                ],
            },
            {
                $set: {
                    session: res.locals.sessionId,
                    name: body.name,
                    currentEmail: user.email,
                    newEmail: body.email,
                    tokenHash,
                    currentOtpHash,
                    newOtpHash,
                    attempts: 0,
                    expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS),
                },
            },
            { upsert: true, returnDocument: 'after', runValidators: true },
        );
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        res.status(429).json({ Message: 'Wait at least one minute before requesting new codes.' });
        return;
    }

    try {
        await sendEmailChangeCode(user.email, currentCode, 'current');
        await sendEmailChangeCode(body.email, newCode, 'new');
    } catch {
        await emailChangeModel.deleteOne({ user: user._id, tokenHash });
        res.status(503).json({ Message: 'Verification codes could not be sent. Please try again.' });
        return;
    }

    res.json({ Message: 'Verification codes requested.', changeToken });
}

export async function confirmEmailChange(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateEmailChangeVerification, req.body, res);
    if (!body) return;

    const tokenHash = hashRegistrationToken(body.changeToken);
    const pendingFilter = {
        user: res.locals.userId,
        session: res.locals.sessionId,
        currentEmail: res.locals.userEmail,
        tokenHash,
        expiresAt: { $gt: new Date() },
    };

    const challenge = await emailChangeModel
        .findOneAndUpdate(
            { ...pendingFilter, attempts: { $lt: OTP_MAX_ATTEMPTS } },
            { $inc: { attempts: 1 } },
            { returnDocument: 'after', timestamps: false },
        )
        .select('+currentOtpHash +newOtpHash');

    const currentMatches = challenge && matchesOtp(
        challenge.currentEmail,
        body.currentCode,
        challenge.currentOtpHash,
        `email-change-current:${tokenHash}`,
    );
    const newMatches = challenge && matchesOtp(
        challenge.newEmail,
        body.newCode,
        challenge.newOtpHash,
        `email-change-new:${tokenHash}`,
    );

    if (!challenge || !currentMatches || !newMatches) {
        res.status(400).json({ Message: INVALID_CODE_MSG });
        return;
    }

    const consumed = await emailChangeModel.findOneAndDelete({
        ...pendingFilter,
        _id: challenge._id,
        expiresAt: { $gt: new Date() },
    });
    if (!consumed) {
        res.status(400).json({ Message: INVALID_CODE_MSG });
        return;
    }

    if (await userRegisterModel.exists({ _id: { $ne: challenge.user }, email: challenge.newEmail }).collation(emailCollation)) {
        res.status(409).json({
            Message: 'This email address is unavailable. Request new codes with a different address.',
        });
        return;
    }

    let updated;
    try {
        updated = await userRegisterModel
            .findOneAndUpdate(
                {
                    _id: challenge.user,
                    email: challenge.currentEmail,
                    ...sessionVersionFilter(res.locals.sessionVersion),
                },
                {
                    $set: { name: challenge.name, email: challenge.newEmail },
                    $unset: { passwordReset: '' },
                    $inc: { sessionVersion: 1 },
                },
                { returnDocument: 'after', runValidators: true },
            )
            .select('name email sessionVersion');
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        res.status(409).json({
            Message: 'This email address is unavailable. Request new codes with a different address.',
        });
        return;
    }

    if (!updated) {
        res.status(400).json({ Message: INVALID_CODE_MSG });
        return;
    }

    await setSession(req, res, updated._id.toString(), updated.sessionVersion);
    res.json({ name: updated.name ?? '', email: updated.email });
}
