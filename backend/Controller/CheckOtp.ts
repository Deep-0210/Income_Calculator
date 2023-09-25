import { Request, Response } from "express";
import { userOtpModel } from '../Models/UserRegisterOtp'
import { userRegisterModel } from '../Models/UserRegister';
import bcrypt from 'bcrypt'
import jwt from 'jsonwebtoken'
import dotenv from 'dotenv'
import { validateSignUpUser } from "../Validation/SignUpValidation";
dotenv.config()

export const checkUserOtp = async (req: Request, res: Response) => {
    try {
        const getOtpData = await await userOtpModel.findOne({ "email": req.body.email }).exec();

        if (getOtpData) {
            if (req.body.otp === getOtpData.otp) {
                const validateUserData = await validateSignUpUser({ email: req.body.email, password: req.body.password });

                if (validateUserData.error) {
                    res.status(400).json({ "Message": validateUserData.error.details[0].message });
                }
                else {
                    req.body.password = await bcrypt.hash(req.body.password, 10);

                    const newUser = {
                        email: req.body.email,
                        password: req.body.password
                    };

                    const token = await jwt.sign({ email: req.body.email }, `${process.env.JWT_ENCRYPT}`);

                    const createNewUser = new userRegisterModel(newUser);
                    createNewUser.save().then(() => res.status(200).json({ "Message": token })).catch((err) => res.status(500).json({ "Message": err }));
                }
            }
            else {
                res.status(200).json({ "Message": "Wrong OTP" });
            }
        }
        else {
            res.status(400).json({ "Message": "Something Went Wrong" });
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
}