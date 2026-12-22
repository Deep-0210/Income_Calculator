import mongoose, { Schema } from 'mongoose';

const bank = new Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: { type: String, required: true },
}, { timestamps: true });

bank.index({ user: 1, nameKey: 1 }, { unique: true });

export const bankModel = mongoose.model('bank', bank);
