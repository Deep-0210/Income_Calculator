import { waitUntil } from '@vercel/functions';
import bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { setImmediate } from 'node:timers/promises';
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
    sendPasswordResetCode,
    sendPasswordResetNotice,
} from '../Security/otp';
import { claimCooldown } from '../Security/rateLimit';
import { clearSession, sessionVersionFilter } from '../Security/session';
import { parseInput } from '../Utils/http';
import {
    passwordUsesPersonalInfo,
    validatePasswordReset,
    validatePasswordResetRequest,
} from '../Validation/SignUpValidation';

const REQUEST_MSG = 'If an account uses this email address, a reset code will be sent.';
const INVALID_CODE_MSG = 'This reset code is invalid, expired, or has reached its attempt limit. Check your code or request a new one.';
const resetPurpose = (tokenHash: string) => `password-reset:${tokenHash}`;

async function deliverResetCode(email: string, tokenHash: string, requestedAt: Date): Promise<void> {
    const user = await userRegisterModel
        .findOne({ email })
        .collation(emailCollation)
        .select('email sessionVersion +passwordReset')
        .lean();
    if (!user) return;

    let otp = generateOtp();
    const previousReset = user.passwordReset;
    while (previousReset && matchesOtp(email, otp, previousReset.otpHash, resetPurpose(previousReset.tokenHash))) {
        otp = generateOtp();
    }

    const accountFilter = {
        _id: user._id,
        email: user.email,
        ...sessionVersionFilter(user.sessionVersion ?? 0),
    };

    const previous = await userRegisterModel
        .findOneAndUpdate(
            { ...accountFilter, 'passwordReset.requestedAt': { $not: { $gte: requestedAt } } },
            {
                $set: {
                    passwordReset: {
                        tokenHash,
                        otpHash: hashOtp(email, otp, resetPurpose(tokenHash)),
                        attempts: 0,
                        requestedAt,
                        expiresAt: new Date(requestedAt.getTime() + OTP_LIFETIME_MS),
                    },
                },
            },
            { returnDocument: 'before', timestamps: false },
        )
        .select('+passwordReset')
        .lean();

    if (!previous) return;

    try {
        await sendPasswordResetCode(user.email, otp);
    } catch {
        // Restore the previous reset challenge only if this failed delivery still owns it.
        const rollback = previous.passwordReset
            ? { $set: { passwordReset: previous.passwordReset } }
            : { $unset: { passwordReset: '' } };
        await userRegisterModel.updateOne(
            { ...accountFilter, 'passwordReset.tokenHash': tokenHash },
            rollback,
            { timestamps: false },
        );
        throw new Error('Password reset email delivery failed');
    }
}

export async function startPasswordReset(req: Request, res: Response): Promise<void> {
    const body = parseInput(validatePasswordResetRequest, req.body, res);
    if (!body) return;

    if (!canSendOtp()) {
        res.status(503).json({ Message: 'Password reset email is temporarily unavailable.' });
        return;
    }

    const { email } = body;
    if (!await claimCooldown('password-reset', email, OTP_RESEND_MS)) {
        res.status(429).json({ Message: 'Wait at least one minute before requesting another reset code.' });
        return;
    }

    const resetToken = generateRegistrationToken();
    const tokenHash = hashRegistrationToken(resetToken);
    const requestedAt = new Date();

    // Run lookup and SMTP after responding so every email sees the same response timing.
    waitUntil(
        setImmediate()
            .then(() => deliverResetCode(email, tokenHash, requestedAt))
            .catch(() => { console.error('Unable to deliver password reset code.'); }),
    );
    res.status(202).json({ Message: REQUEST_MSG, resetToken });
}

export async function confirmPasswordReset(req: Request, res: Response): Promise<void> {
    const body = parseInput(validatePasswordReset, req.body, res);
    if (!body) return;

    const { email, resetToken, otp, password } = body;
    const tokenHash = hashRegistrationToken(resetToken);

    const user = await userRegisterModel
        .findOneAndUpdate(
            {
                email,
                'passwordReset.tokenHash': tokenHash,
                'passwordReset.expiresAt': { $gt: new Date() },
                'passwordReset.attempts': { $lt: OTP_MAX_ATTEMPTS },
            },
            { $inc: { 'passwordReset.attempts': 1 } },
            { collation: emailCollation, returnDocument: 'after', timestamps: false },
        )
        .select('name email sessionVersion +passwordReset')
        .lean();

    const expectedHash = user?.passwordReset?.otpHash ?? '0'.repeat(64);
    const valid = matchesOtp(email, otp, expectedHash, resetPurpose(tokenHash));
    if (!user || !valid) {
        res.status(400).json({ Message: INVALID_CODE_MSG });
        return;
    }

    const policyError = passwordUsesPersonalInfo(password, user.name ?? '', user.email);
    if (policyError) {
        res.status(400).json({ Message: policyError });
        return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const result = await userRegisterModel.updateOne(
        {
            _id: user._id,
            email: user.email,
            ...sessionVersionFilter(user.sessionVersion ?? 0),
            'passwordReset.tokenHash': tokenHash,
            'passwordReset.expiresAt': { $gt: new Date() },
        },
        {
            $set: { password: passwordHash },
            $unset: { passwordReset: '' },
            $inc: { sessionVersion: 1 },
        },
    );

    if (result.modifiedCount === 0) {
        res.status(400).json({ Message: INVALID_CODE_MSG });
        return;
    }

    clearSession(res);
    waitUntil(
        setImmediate()
            .then(() => sendPasswordResetNotice(user.email))
            .catch(() => { console.error('Unable to deliver password reset notification.'); }),
    );
    res.json({ Message: 'Password updated. Sign in with your new password.' });
}
