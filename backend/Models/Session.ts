import mongoose, { Schema } from 'mongoose';

const session = new mongoose.Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    expiresAt: { type: Date, required: true },
    version: { type: Number, default: 0 },
});

session.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const sessionModel = mongoose.model('session', session);
