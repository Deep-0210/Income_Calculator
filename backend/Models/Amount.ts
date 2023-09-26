import mongoose, { Schema } from "mongoose";

const userAmount = new mongoose.Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser' },
    amount: { type: Number, required: true },
    amountType: { type: String, required: true },
    description: { type: String },
    date: { type: String, required: true },
    amountDateMonth: { type: Number, require: true },
    amountDateYear: { type: Number, require: true }
},
    { timestamps: true }
);

export const userAmountModel = mongoose.model('userAmount', userAmount);