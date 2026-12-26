import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { emailCollation, userRegisterModel } from '../Models/UserRegister';
import { userOtpModel } from '../Models/UserRegisterOtp';
import {
    canSendOtp,
    generateOtp,
    generateRegistrationToken,
    hashOtp,
    hashRegistrationToken,
    OTP_LIFETIME_MS,
    OTP_RESEND_MS,
    sendOtp,
} from '../Security/otp';
import { claimCooldown, releaseCooldown } from '../Security/rateLimit';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { validateRegistrationResend, validateSignUpUser } from '../Validation/SignUpValidation';

// Keep responses identical whether an email is already registered or not (prevents account enumeration).
const GENERIC_REGISTRATION_MSG = 'If this email can be registered, a code has been sent.';
const COOLDOWN_MSG = 'Wait at least one minute before requesting another registration code.';

function generateDistinctOtp(email: string, previousOtpHash: string): string {
    let otp = generateOtp();
    while (hashOtp(email, otp) === previousOtpHash) {
        otp = generateOtp();
    }
    return otp;
}

export async function startRegistration(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateSignUpUser, req.body, res);
    if (!body) return;

    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Registration email is temporarily unavailable.' });
        return;
    }

    const { name, email, password } = body;
    const cooldown = await claimCooldown('registration', email, OTP_RESEND_MS);
    if (!cooldown) {
        res.status(429).json({ Message: COOLDOWN_MSG });
        return;
    }

    const registrationToken = generateRegistrationToken();
    const registrationHash = hashRegistrationToken(registrationToken);
    const passwordHash = await bcrypt.hash(password, 12);

    const existingUser = await userRegisterModel.exists({ email }).collation(emailCollation);
    if (existingUser) {
        res.json({ Message: GENERIC_REGISTRATION_MSG, registrationToken });
        return;
    }

    const otp = generateOtp();
    const otpHash = hashOtp(email, otp);
    const now = new Date();
    const resendCutoff = new Date(now.getTime() - OTP_RESEND_MS);
    const expiresAt = new Date(now.getTime() + OTP_LIFETIME_MS);

    try {
        await userOtpModel.findOneAndUpdate(
            {
                email,
                $or: [{ updatedAt: { $lte: resendCutoff } }, { updatedAt: { $exists: false } }],
            },
            {
                $set: { name, email, otpHash, registrationHash, passwordHash, attempts: 0, expiresAt },
                $unset: { otp: '' },
            },
            { upsert: true, returnDocument: 'after', strict: false, collation: emailCollation, runValidators: true },
        );
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            await releaseCooldown(cooldown);
            res.status(429).json({ Message: COOLDOWN_MSG });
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

    res.json({ Message: GENERIC_REGISTRATION_MSG, registrationToken });
}

export async function resendRegistration(req: Request, res: Response): Promise<void> {
    const body = parseInput(validateRegistrationResend, req.body, res);
    if (!body) return;

    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Registration email is temporarily unavailable.' });
        return;
    }

    const { email, registrationToken } = body;
    const cooldown = await claimCooldown('registration', email, OTP_RESEND_MS);
    if (!cooldown) {
        res.status(429).json({ Message: COOLDOWN_MSG });
        return;
    }

    const registrationHash = hashRegistrationToken(registrationToken);
    const now = new Date();
    const eligibleFilter = {
        email,
        registrationHash,
        expiresAt: { $gt: now },
        updatedAt: { $lte: new Date(now.getTime() - OTP_RESEND_MS) },
    };

    const challenge = await userOtpModel.findOne(eligibleFilter).collation(emailCollation).select('+otpHash');
    if (!challenge) {
        res.json({ Message: GENERIC_REGISTRATION_MSG });
        return;
    }

    const otp = generateDistinctOtp(email, challenge.otpHash);
    const otpHash = hashOtp(email, otp);
    const expiresAt = new Date(now.getTime() + OTP_LIFETIME_MS);

    const previous = await userOtpModel
        .findOneAndUpdate(
            { ...eligibleFilter, _id: challenge._id, otpHash: challenge.otpHash },
            { $set: { otpHash, attempts: 0, expiresAt } },
            { returnDocument: 'before', collation: emailCollation },
        )
        .select('+otpHash');

    // Keep the response generic for unknown, completed, or racing resend requests.
    if (!previous) {
        res.json({ Message: GENERIC_REGISTRATION_MSG });
        return;
    }

    try {
        await sendOtp(email, otp);
    } catch {
        // Restore the previous OTP challenge if delivery fails.
        await userOtpModel.updateOne(
            { _id: previous._id, registrationHash, otpHash },
            {
                $set: { otpHash: previous.otpHash, expiresAt: previous.expiresAt, updatedAt: previous.updatedAt },
                $max: { attempts: previous.attempts },
            },
            { timestamps: false },
        );
        await releaseCooldown(cooldown);
        res.status(503).json({ Message: 'Registration email could not be sent. Please try again.' });
        return;
    }

    res.json({ Message: GENERIC_REGISTRATION_MSG });
}
