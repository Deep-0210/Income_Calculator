import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { userOtpModel } from '../Models/UserRegisterOtp';
import { canSendOtp, generateOtp, generateRegistrationToken, hashOtp, hashRegistrationToken, OTP_LIFETIME_MS, OTP_RESEND_MS, sendOtp } from '../Security/otp';
import { validateSignUpUser } from '../Validation/SignUpValidation';

const registrationMessage = 'If this email can be registered, a code has been sent.';

export async function startRegistration(req: Request, res: Response): Promise<void> {
    const { error, value } = validateSignUpUser(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Registration email is temporarily unavailable.' });
        return;
    }

    const { name, email, password } = value;
    const registrationToken = generateRegistrationToken();
    const registrationHash = hashRegistrationToken(registrationToken);
    const passwordHash = await bcrypt.hash(password, 12);
    const existingUser = await userRegisterModel.exists({ email }).collation(emailCollation);
    if (existingUser) {
        res.json({ Message: registrationMessage, registrationToken });
        return;
    }

    const otp = generateOtp();
    const otpHash = hashOtp(email, otp);
    const now = new Date();
    try {
        await userOtpModel.findOneAndUpdate(
            { email, $or: [{ updatedAt: { $lte: new Date(now.getTime() - OTP_RESEND_MS) } }, { updatedAt: { $exists: false } }] },
            { $set: { name, email, otpHash, registrationHash, passwordHash, attempts: 0, expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS) }, $unset: { otp: '' } },
            { upsert: true, returnDocument: 'after', strict: false, collation: emailCollation, runValidators: true },
        );
    } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
            // A recent registration request already exists for this email.
            res.json({ Message: registrationMessage, registrationToken });
            return;
        }
        throw error;
    }

    try {
        await sendOtp(email, otp);
    } catch {
        await userOtpModel.deleteOne({ email, otpHash, registrationHash });
        res.status(503).json({ Message: 'Registration email could not be sent. Please try again.' });
        return;
    }
    res.json({ Message: registrationMessage, registrationToken });
}
