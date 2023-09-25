import mongoose from "mongoose";

const UserRegister = new mongoose.Schema({
    email: { type: String, required: true },
    password: { type: String, required: true }
},
    { timestamps: true }
);

export const userRegisterModel = mongoose.model('registerUser', UserRegister);