import mongoose from 'mongoose';
import { emailCollation } from './UserRegister';

const userOtp = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 100, default: '' },
    email: { type: String, required: true, trim: true, lowercase: true },
    otpHash: { type: String, required: true, select: false },
    registrationHash: { type: String, required: true, select: false },
    passwordHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0, min: 0 },
}, { timestamps: true });

userOtp.index({ email: 1 }, { unique: true, collation: emailCollation });
userOtp.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const userOtpModel = mongoose.model('userOtp', userOtp);
