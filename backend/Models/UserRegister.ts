import mongoose from 'mongoose';

export const emailCollation = { locale: 'en', strength: 2 };

const userRegister = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 100, default: '' },
    email: { type: String, required: true, trim: true, lowercase: true },
    password: { type: String, required: true, select: false },
    sessionVersion: { type: Number, default: 0, select: false },
}, { timestamps: true });

userRegister.index({ email: 1 }, { unique: true, collation: emailCollation });

export const userRegisterModel = mongoose.model('registerUser', userRegister);
