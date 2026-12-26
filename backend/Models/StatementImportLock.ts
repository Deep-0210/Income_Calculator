import mongoose, { Schema } from 'mongoose';

const schema = new Schema({
    _id: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, required: true },
    bankId: { type: Schema.Types.ObjectId, required: true },
    importId: { type: Schema.Types.ObjectId, required: true },
    token: { type: String, required: true },
    expiresAt: { type: Date, required: true },
});

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ user: 1, importId: 1 });

export const statementImportLockModel = mongoose.model('StatementImportLock', schema);
