import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { AmountInput, validateAddAmount, validateAmountId, validatePagination, validateUpdateAmount } from '../Validation/ValidateAddAmount';

function amountFields(value: AmountInput) {
    return {
        amount: value.amount,
        amountType: value.amountType,
        description: value.description,
        date: value.amountDate,
        amountDateMonth: Number(value.amountDate.slice(5, 7)),
        amountDateYear: Number(value.amountDate.slice(0, 4)),
    };
}

export async function addAmount(req: Request, res: Response): Promise<void> {
    const { error, value } = validateAddAmount(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    await userAmountModel.create({ user: res.locals.userId, ...amountFields(value) });
    res.status(201).json({ Message: 'Data Added Successfully' });
}

export async function getAddedData(req: Request, res: Response): Promise<void> {
    let query: unknown;
    try {
        if (typeof req.query.pageNo !== 'string') throw new Error('Invalid pagination');
        query = JSON.parse(req.query.pageNo);
    } catch {
        res.status(400).json({ Message: 'Invalid pagination parameters.' });
        return;
    }
    const { error, value } = validatePagination(query);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }

    const user: Types.ObjectId = res.locals.userId;
    const { pageNo, rowPerPage, month, year } = value;
    const monthFilter = { user, amountDateMonth: month, amountDateYear: year };
    const [entries, count, totals] = await Promise.all([
        userAmountModel.find(monthFilter).select('amount amountType description date').sort({ date: -1, _id: -1 })
            .skip((pageNo - 1) * rowPerPage).limit(rowPerPage).lean(),
        userAmountModel.countDocuments(monthFilter),
        userAmountModel.aggregate<{
            _id: 'Debit' | 'Credit'; total: number; monthly: number;
        }>([
            { $match: { user, amountType: { $in: ['Debit', 'Credit'] } } },
            { $group: {
                _id: '$amountType',
                total: { $sum: { $toDecimal: '$amount' } },
                monthly: { $sum: { $cond: [{ $and: [{ $eq: ['$amountDateMonth', month] }, { $eq: ['$amountDateYear', year] }] }, { $toDecimal: '$amount' }, 0] } },
            } },
            { $project: { total: { $toDouble: { $round: ['$total', 2] } }, monthly: { $toDouble: { $round: ['$monthly', 2] } } } },
        ]),
    ]);
    const debit = totals.find(total => total._id === 'Debit');
    const credit = totals.find(total => total._id === 'Credit');
    res.json({
        DebitData: [{ totalDebitAmount: debit?.monthly ?? 0 }],
        CreditData: [{ totalCreditAmount: credit?.monthly ?? 0 }],
        UserAllDAta: entries,
        length: Math.ceil(count / rowPerPage),
        userTotalDebit: [{ totalDebitAmount: debit?.total ?? 0 }],
        userTotalCredit: [{ totalCreditAmount: credit?.total ?? 0 }],
    });
}

export async function updateUserData(req: Request, res: Response): Promise<void> {
    const { error, value } = validateUpdateAmount(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    const result = await userAmountModel.updateOne(
        { _id: value.id, user: res.locals.userId },
        { $set: amountFields(value) },
        { runValidators: true },
    );
    if (result.matchedCount === 0) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }
    res.json({ Message: 'Data Updated Successfully' });
}

export async function deleteUserData(req: Request, res: Response): Promise<void> {
    const { error, value } = validateAmountId(req.query.id);
    if (error) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }
    const result = await userAmountModel.deleteOne({ _id: value, user: res.locals.userId });
    if (result.deletedCount === 0) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }
    res.json({ Message: 'Data Deleted Successfully' });
}
