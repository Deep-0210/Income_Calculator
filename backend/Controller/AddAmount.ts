import { Request, Response } from "express";
import { validateAddAmount } from "../Validation/ValidateAddAmount";
import { userRegisterModel } from "../Models/UserRegister";
import { userAmountModel } from "../Models/Amount";
import mongoose from "mongoose";

export const addAmount = async (req: Request, res: Response) => {
    try {

        const userData = await userRegisterModel.findOne({ "email": req.body.email }).exec();

        if (userData) {
            const validateAmount = await validateAddAmount({ amount: req.body.amount, amountType: req.body.amountType, description: req.body.description, amountDate: req.body.amountDate });

            if (validateAmount.error) {
                res.status(400).json({ "Message": validateAmount.error.details[0].message });
            }
            else {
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
                addNewAmount.save().then(() => res.status(200).json({ "Message": "Data Added Successfully" })).catch((err) => res.status(500).json({ "Message": err }));
            }
        }
        else {
            res.status(400).json({ "Message": "Something Went Wrong" });
        }
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
};

export const getAddedData = async (req: Request, res: Response) => {
    try {

        const userData = await userRegisterModel.findOne({ "email": req.body.email }).exec();

        // const userAddedData = await userAmountModel.find({ user: userData?._id, amountDateMonth: new Date().getMonth() + 1, amountDateYear: new Date().getFullYear() }).exec();
        const userAddedData = await userAmountModel.find({ user: userData?._id, amountDateMonth: 9, amountDateYear: 2023 }).sort({ date: 1 }).exec();

        // const debitData = await userAmountModel.aggregate([
        //     { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": new Date().getMonth() + 1, "amountDateYear": new Date().getFullYear(), "amountType": "Debit" } },
        //     { $group: { _id: null, totalDebitAmount: { $sum: "$amount" } } }
        // ]).exec();

        const debitData = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": 9, "amountDateYear": 2023, "amountType": "Debit" } },
            { $group: { _id: null, totalDebitAmount: { $sum: "$amount" } } }
        ]).exec();

        // const creditData = await userAmountModel.aggregate([
        //     { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": new Date().getMonth() + 1, "amountDateYear": new Date().getFullYear(), "amountType": "Credit" } },
        //     { $group: { _id: null, totalCreditAmount: { $sum: "$amount" } } }
        // ]).exec();

        const creditData = await userAmountModel.aggregate([
            { $match: { "user": new mongoose.Types.ObjectId(userData?._id), "amountDateMonth": 9, "amountDateYear": 2023, "amountType": "Credit" } },
            { $group: { _id: null, totalCreditAmount: { $sum: "$amount" } } }
        ]).exec();

        const data: any = JSON.parse(req.query.pageNo as string);
        const startIndex = (parseInt(data.pageNo as string) - 1) * data.rowPerPage;
        const endIndex = startIndex + data.rowPerPage;

        const sendData = userAddedData.slice(startIndex, endIndex);

        res.status(200).json({ DebitData: debitData, CreditData: creditData, UserAllDAta: sendData, length: Math.ceil((userAddedData.length) / data.rowPerPage) })
    } catch (error) {
        res.status(500).json({ "Message": "Something Went Wrong" });
    }
}