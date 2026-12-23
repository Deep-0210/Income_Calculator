import { Request, Response } from 'express';
import { userOtpModel } from '../Models/UserRegisterOtp';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { matchesOtp, hashRegistrationToken, OTP_MAX_ATTEMPTS } from '../Security/otp';
import { setSession } from '../Security/session';
import { validateOtp } from '../Validation/SignUpValidation';

const invalidOtp = 'Invalid or expired registration code. Check your code or request a new one.';

export async function verifyRegistration(req: Request, res: Response): Promise<void> {
    const { error, value } = validateOtp(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }

    const { email, otp, registrationToken } = value;
    const registrationHash = hashRegistrationToken(registrationToken);
    const challenge = await userOtpModel.findOneAndUpdate(
        { email, registrationHash, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
        { $inc: { attempts: 1 } },
        { returnDocument: 'after', timestamps: false, collation: emailCollation },
    ).select('+otpHash +passwordHash');

    if (!challenge || !matchesOtp(email, otp, challenge.otpHash)) {
        res.status(400).json({ Message: invalidOtp });
        return;
    }

    const consumed = await userOtpModel.findOneAndDelete({
        _id: challenge._id,
        otpHash: challenge.otpHash,
        registrationHash,
        expiresAt: { $gt: new Date() },
    });
    if (!consumed) {
        res.status(400).json({ Message: invalidOtp });
        return;
    }

    try {
        const user = await userRegisterModel.create({ name: challenge.name ?? '', email, password: challenge.passwordHash });
        await setSession(req, res, user._id.toString());
        res.status(201).json({ Message: 'Success', user: { name: user.name ?? '', email: user.email } });
    } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
            res.status(400).json({ Message: invalidOtp });
            return;
        }
        throw error;
    }
}
