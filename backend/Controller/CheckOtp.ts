import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { userOtpModel } from '../Models/UserRegisterOtp';
import { hashRegistrationToken, matchesOtp, OTP_MAX_ATTEMPTS } from '../Security/otp';
import { setSession } from '../Security/session';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { validateOtp } from '../Validation/SignUpValidation';

const INVALID_OTP_MSG = 'Invalid or expired registration code. Check your code or request a new one.';

export async function verifyRegistration(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateOtp, req.body, res);
    if (!body) return;

    const { email, otp, registrationToken } = body;
    const registrationHash = hashRegistrationToken(registrationToken);

    const challenge = await userOtpModel
        .findOneAndUpdate(
            { email, registrationHash, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
            { $inc: { attempts: 1 } },
            { returnDocument: 'after', timestamps: false, collation: emailCollation },
        )
        .select('+otpHash +passwordHash');

    if (!challenge || !matchesOtp(email, otp, challenge.otpHash)) {
        res.status(400).json({ Message: INVALID_OTP_MSG });
        return;
    }

    const consumed = await userOtpModel.findOneAndDelete({
        _id: challenge._id,
        otpHash: challenge.otpHash,
        registrationHash,
        expiresAt: { $gt: new Date() },
    });
    if (!consumed) {
        res.status(400).json({ Message: INVALID_OTP_MSG });
        return;
    }

    try {
        const user = await userRegisterModel.create({
            name: challenge.name ?? '',
            email,
            password: challenge.passwordHash,
        });
        await setSession(req, res, user._id.toString());
        res.status(201).json({
            Message: 'Success',
            user: { name: user.name ?? '', email: user.email },
        });
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            res.status(400).json({ Message: INVALID_OTP_MSG });
            return;
        }
        throw error;
    }
}
