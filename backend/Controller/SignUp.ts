import { Request, Response } from 'express'
import { userRegisterModel } from '../Models/UserRegister';
import { validateSignUpUser } from '../Validation/SignUpValidation';
import { userOtpModel } from '../Models/UserRegisterOtp'

export const checkUser = async (req: Request, res: Response) => {
    try {

        const checkUser = await userRegisterModel.findOne({ "email": req.body.email }).exec();

        if (checkUser) {
            res.status(200).json({ "Message": "User Already Exist" });
        }
        else {

            const OTP = Math.floor(Math.random() * 1000000);
            const validateConstrain = validateSignUpUser(req.body);

            if (validateConstrain.error) {
                res.status(400).json({ "Message": validateConstrain.error.details[0].message });
            }
            else {
                const checkOtpExist = await userOtpModel.findOne({ "email": req.body.email }).exec();

                if (checkOtpExist) {

                    await userOtpModel.findByIdAndUpdate(checkOtpExist._id, { otp: OTP.toString() }, { new: true }).then(() => res.status(200).json({ "Message": "OTP Generated Successfully" })).catch((err) => res.status(500).json({ "Message": err }));
                }
                else {
                    const newOtp = {
                        email: req.body.email,
                        otp: OTP.toString()
                    };

                    const userOtp = new userOtpModel(newOtp);

                    console.log("Line 42")
                    await userOtp.save().then(() => res.status(200).json({ "Message": "OTP Generated Successfully" })).catch((err) => res.status(500).json({ "Message": err }));
                }
            }
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong!!" });
    }
};