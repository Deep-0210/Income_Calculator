import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { userOtpModel } from '../Models/UserRegisterOtp';
import { canSendOtp, generateOtp, generateRegistrationToken, hashOtp, hashRegistrationToken, OTP_LIFETIME_MS, OTP_RESEND_MS, sendOtp } from '../Security/otp';
import { validateRegistrationResend, validateSignUpUser } from '../Validation/SignUpValidation';
import { claimCooldown, releaseCooldown } from '../Security/rateLimit';

const registrationMessage = 'If this email can be registered, a code has been sent.';
const cooldownMessage = 'Wait at least one minute before requesting another registration code.';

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
    const cooldown = await claimCooldown('registration', email, OTP_RESEND_MS);
    if (!cooldown) {
        res.status(429).json({ Message: cooldownMessage });
        return;
    }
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
            await releaseCooldown(cooldown);
            res.status(429).json({ Message: cooldownMessage });
            return;
        }
        throw error;
    }

    try {
        await sendOtp(email, otp);
    } catch {
        await userOtpModel.deleteOne({ email, otpHash, registrationHash });
        await releaseCooldown(cooldown);
        res.status(503).json({ Message: 'Registration email could not be sent. Please try again.' });
        return;
    }
    res.json({ Message: registrationMessage, registrationToken });
}

export async function resendRegistration(req: Request, res: Response): Promise<void> {
    const { error, value } = validateRegistrationResend(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Registration email is temporarily unavailable.' });
        return;
    }

    const { email, registrationToken } = value;
    const cooldown = await claimCooldown('registration', email, OTP_RESEND_MS);
    if (!cooldown) {
        res.status(429).json({ Message: cooldownMessage });
        return;
    }
    const registrationHash = hashRegistrationToken(registrationToken);
    const now = new Date();
    const eligible = {
        email, registrationHash, expiresAt: { $gt: now }, updatedAt: { $lte: new Date(now.getTime() - OTP_RESEND_MS) },
    };
    const challenge = await userOtpModel.findOne(eligible).collation(emailCollation).select('+otpHash');
    if (!challenge) {
        res.json({ Message: registrationMessage });
        return;
    }
    let otp = generateOtp();
    while (hashOtp(email, otp) === challenge.otpHash) otp = generateOtp();
    const otpHash = hashOtp(email, otp);
    const previous = await userOtpModel.findOneAndUpdate({ ...eligible, _id: challenge._id, otpHash: challenge.otpHash }, {
        $set: { otpHash, attempts: 0, expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS) },
    }, { returnDocument: 'before', collation: emailCollation }).select('+otpHash');

    // Keep the response generic for unknown, completed, and recently requested registrations.
    if (!previous) {
        res.json({ Message: registrationMessage });
        return;
    }
    try {
        await sendOtp(email, otp);
    } catch {
        await userOtpModel.updateOne({ _id: previous._id, registrationHash, otpHash }, {
            $set: { otpHash: previous.otpHash, expiresAt: previous.expiresAt, updatedAt: previous.updatedAt },
            $max: { attempts: previous.attempts },
        }, { timestamps: false });
        await releaseCooldown(cooldown);
        res.status(503).json({ Message: 'Registration email could not be sent. Please try again.' });
        return;
    }
    res.json({ Message: registrationMessage });
}
