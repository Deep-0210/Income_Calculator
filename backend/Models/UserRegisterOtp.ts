import mongoose from "mongoose";

const userOtp = new mongoose.Schema({
    email: { type: String, required: true },
    otp: { type: String, required: true }
},
    { timestamps: true }
);

export const userOtpModel = mongoose.model('userOtp', userOtp);