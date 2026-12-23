import mongoose, { Schema } from 'mongoose';

const emailChange = new Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    session: { type: Schema.Types.ObjectId, ref: 'session', required: true },
    name: { type: String, required: true, maxlength: 100 },
    currentEmail: { type: String, required: true },
    newEmail: { type: String, required: true },
    tokenHash: { type: String, required: true, select: false },
    currentOtpHash: { type: String, required: true, select: false },
    newOtpHash: { type: String, required: true, select: false },
    attempts: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
}, { timestamps: true });

emailChange.index({ user: 1 }, { unique: true });
emailChange.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const emailChangeModel = mongoose.model('emailChange', emailChange);
