import mongoose, { Schema } from 'mongoose';
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '../Utils/currency';

const bank = new Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    nameKey: { type: String, required: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, default: DEFAULT_CURRENCY },
    currencyBackfilled: { type: Boolean, select: false },
}, { timestamps: true });

bank.index({ user: 1, nameKey: 1 }, { unique: true });

export const bankModel = mongoose.model('bank', bank);
