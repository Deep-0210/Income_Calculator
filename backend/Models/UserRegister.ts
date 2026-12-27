import mongoose from 'mongoose';

export const emailCollation = { locale: 'en', strength: 2 };

const passwordReset = new mongoose.Schema({
    tokenHash: { type: String, required: true },
    otpHash: { type: String, required: true },
    attempts: { type: Number, required: true },
    requestedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
}, { _id: false });

const userRegister = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 100, default: '' },
    email: { type: String, required: true, trim: true, lowercase: true },
    password: { type: String, required: true, select: false },
    sessionVersion: { type: Number, default: 0, select: false },
    legacyBanksLinked: { type: Boolean, default: false, select: false },
    // Keep the reset on the account so consuming it and changing credentials are atomic.
    passwordReset: { type: passwordReset, select: false },
}, { timestamps: true });

userRegister.index({ email: 1 }, { unique: true, collation: emailCollation });

export const userRegisterModel = mongoose.model('registerUser', userRegister);
