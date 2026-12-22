import mongoose from 'mongoose';

const rateLimitSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    hits: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
}, { versionKey: false });

rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const rateLimitModel = mongoose.model('rateLimit', rateLimitSchema);
