import { Request, Response } from "express";
import { validateAddAmount } from "../Validation/ValidateAddAmount";
import { userRegisterModel } from "../Models/UserRegister";
import { userAmountModel } from "../Models/Amount";
import mongoose from "mongoose";

export const addAmount = async (req: Request, res: Response) => {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {

        const userData = await userRegisterModel.findOne({ "email": req.body.email }).session(session);

        if (userData) {
            const validateAmount = await validateAddAmount({ amount: req.body.amount, amountType: req.body.amountType, description: req.body.description, amountDate: req.body.amountDate });

            if (validateAmount.error) {
                await session.abortTransaction();
                session.endSession();
                res.status(400).json({ "Message": validateAmount.error.details[0].message });
            }
            
            const newAddAmount = {
                user: userData._id,
                amount: req.body.amount,
                amountType: req.body.amountType,
                description: req.body.description,
                date: req.body.amountDate,
                amountDateMonth: new Date(req.body.amountDate).getMonth() + 1,
                amountDateYear: new Date(req.body.amountDate).getFullYear()
            };

            const addNewAmount = new userAmountModel(newAddAmount);
            await addNewAmount.save({ session });

            await session.commitTransaction();
            session.endSession();

            res.status(200).json({ "Message": "Data Added Successfully" });
        }
        else {
            await session.abortTransaction();
            session.endSession();
            res.status(404).json({ "Message": "User not found" });
        }
    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
};

export const getAddedData = async (req: Request, res: Response) => {
    try {

        const data: any = JSON.parse(req.query.pageNo as string);

        const userData = await userRegisterModel.findOne({ "email": req.body.email });

        const userAddedData = await userAmountModel.find({ user: userData?._id, amountDateMonth: data.month, amountDateYear: data.year }).sort({ "date": 1 });

        const userTotalDebit = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountType": "Debit" } },
            { $group: { _id: null, totalDebitAmount: { $sum: "$amount" } } }
        ]);

        const userTotalCredit = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountType": "Credit" } },
            { $group: { _id: null, totalCreditAmount: { $sum: "$amount" } } }
        ]);

        const debitData = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": data.month, "amountDateYear": data.year, "amountType": "Debit" } },
            { $group: { _id: null, totalDebitAmount: { $sum: "$amount" } } }
        ]);

        const creditData = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": data.month, "amountDateYear": data.year, "amountType": "Credit" } },
            { $group: { _id: null, totalCreditAmount: { $sum: "$amount" } } }
        ]);

        const startIndex = (parseInt(data.pageNo as string) - 1) * data.rowPerPage;
        const endIndex = startIndex + data.rowPerPage;

        const sendData = userAddedData.slice(startIndex, endIndex);

        res.status(200).json({ DebitData: debitData, CreditData: creditData, UserAllDAta: sendData, length: Math.ceil((userAddedData.length) / data.rowPerPage), userTotalDebit: userTotalDebit, userTotalCredit: userTotalCredit })
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
};

// Function to edit user data
export const updateUserData = async (req: Request, res: Response) => {
    try {
        const userData = await userRegisterModel.findOne({ "email": req.body.email });

        if (userData) {
            const validateAmount = await validateAddAmount({ amount: req.body.amount, amountType: req.body.amountType, description: req.body.description, amountDate: req.body.amountDate });

            if (validateAmount.error) {
                res.status(400).json({ "Message": validateAmount.error.details[0].message });
            }
            else {
                userAmountModel.findByIdAndUpdate(req.body.id, {
                    amount: req.body.amount,
                    amountType: req.body.amountType,
                    description: req.body.description,
                    date: req.body.amountDate,
                    amountDateMonth: new Date(req.body.amountDate).getMonth() + 1,
                    amountDateYear: new Date(req.body.amountDate).getFullYear()
                }, { new: true }).then(() => res.status(200).json({ "Message": "Data Updated Successfully" })).catch((err) => res.status(500).json({ "Message": "Something Went Wrong" }));
            }
        }
        else {
            res.status(400).json({ "Message": "Something Went Wrong" })
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
};

// Function to delete record from db
export const deleteUSerData = async (req: Request, res: Response) => {
    try {
        const userData = await userRegisterModel.findOne({ "email": req.body.email });

        if (userData) {
            userAmountModel.findByIdAndDelete(req.query.id).then(() => res.status(200).json({ "Message": "Data Deleted Successfully" })).catch((err) => res.status(500).json({ "Message": "Something Went Wrong" }));
        }
        else {
            res.status(400).json({ "Message": "Something Went Wrong" });
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
}