import mongoose from "mongoose";

const UserRegister = new mongoose.Schema({
    userEmail: { type: String, required: true },
    userPassword: { type: String, required: true }
},
    { timestamps: true }
);

export const userRegiseterModel = mongoose.model('registerUser', UserRegister);