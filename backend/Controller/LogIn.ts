import { Request, Response } from "express";
import { userRegisterModel } from '../Models/UserRegister';
import { validateSignUpUser } from '../Validation/SignUpValidation';
import bcrypt from 'bcrypt'
import dotenv from 'dotenv'
import jwt from 'jsonwebtoken'
dotenv.config()

export const userLogIn = async (req: Request, res: Response) => {
    try {
        const userData = await userRegisterModel.findOne({ "email": req.body.email }).exec();

        if (userData) {
            const validateCredentials = await validateSignUpUser(req.body);

            if (validateCredentials.error) {
                res.status(400).json({ "Message": validateCredentials.error.details[0].message });
            }
            else {
                const validateCredentials = await bcrypt.compare(req.body.password, userData.password);

                console.log(`${process.env.JWT_ENCRYPT}`, "logInToken")

                if (validateCredentials) {
                    const token = await jwt.sign({ "email": userData.email }, `${process.env.JWT_ENCRYPT}`);
                    res.status(200).json({ "Message": "Success", "token": token });
                }
                else {
                    res.status(200).json({ "Message": "Please check your email or password" });
                }
            }
        }
        else {
            res.status(200).json({ "Message": "User Not Exist" });
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
}