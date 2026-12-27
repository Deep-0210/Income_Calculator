import mongoose, { Schema } from 'mongoose';
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from '../Utils/currency';

const userAmount = new mongoose.Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    amount: { type: Number, required: true, min: 0.001, max: 1_000_000_000 },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, default: DEFAULT_CURRENCY },
    amountMinor: { type: String, match: /^[1-9]\d{0,15}$/ },
    currencyBackfilled: { type: Boolean, select: false },
    currencyBackfilledField: { type: String, enum: ['currency', 'amountMinor'], select: false },
    amountType: { type: String, required: true, enum: ['Debit', 'Credit'] },
    bankId: { type: Schema.Types.ObjectId, ref: 'bank', default: null },
    bankName: { type: String, trim: true, maxlength: 100, default: '' },
    description: { type: String, maxlength: 500, default: '' },
    date: { type: String, required: true },
    amountDateMonth: { type: Number, required: true, min: 1, max: 12 },
    amountDateYear: { type: Number, required: true, min: 1900, max: 9999 },
    importId: { type: Schema.Types.ObjectId, immutable: true },
    importBankId: { type: Schema.Types.ObjectId, immutable: true },
    importKey: { type: String, immutable: true },
    importStatementHash: { type: String, immutable: true },
    importSourceRowId: { type: String, immutable: true },
    importReference: { type: String, maxlength: 128, immutable: true },
}, { timestamps: true });

userAmount.index({ user: 1, amountDateYear: 1, amountDateMonth: 1, date: -1, _id: -1 });
userAmount.index({ user: 1, date: -1, _id: -1 });
userAmount.index({ user: 1, bankId: 1, date: -1, _id: -1 });
userAmount.index({ user: 1, currency: 1, date: -1, _id: -1 });
userAmount.index({ user: 1, importBankId: 1, date: 1 }, {
    name: 'import_bank_transaction_date',
    partialFilterExpression: { importBankId: { $type: 'objectId' } },
});
userAmount.index({ user: 1, importBankId: 1, importKey: 1 }, {
    unique: true,
    partialFilterExpression: { importBankId: { $type: 'objectId' }, importKey: { $type: 'string' } },
});
userAmount.index({ user: 1, importBankId: 1, importStatementHash: 1 }, {
    partialFilterExpression: { importStatementHash: { $type: 'string' } },
});

export const userAmountModel = mongoose.model('userAmount', userAmount);
