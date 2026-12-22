import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { AmountInput, validateAmount, validateAmountId, validatePagination } from '../Validation/ValidateAddAmount';
import { linkLegacyBanks } from './Bank';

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

async function resolveBank(bankId: AmountInput['bankId'], user: Types.ObjectId) {
    if (bankId === undefined) return {};
    if (bankId === null) return { bankId: null, bankName: '' };
    const bank = await bankModel.findOne({ _id: bankId, user }).select('name').lean();
    return bank ? { bankId: bank._id, bankName: bank.name } : null;
}

export async function createTransaction(req: Request, res: Response): Promise<void> {
    const { error, value } = validateAmount(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    const bank = await resolveBank(value.bankId ?? null, res.locals.userId);
    if (!bank) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }
    await userAmountModel.create({ user: res.locals.userId, ...amountFields(value), ...bank });
    res.status(201).json({ Message: 'Data Added Successfully' });
}

export async function listTransactions(req: Request, res: Response): Promise<void> {
    const { error, value } = validatePagination(req.query);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);
    const { page, limit, month, year, from, to, bankId, amountType, search } = value;
    let selectedBankId: Types.ObjectId | null | undefined;
    if (bankId === 'none') selectedBankId = null;
    else if (bankId) {
        const bank = await bankModel.findOne({ _id: bankId, user }).select('_id').lean();
        if (!bank) {
            res.status(400).json({ Message: 'Select a bank from your saved banks.' });
            return;
        }
        selectedBankId = bank._id;
    }

    const baseFilter = {
        user,
        amountType: amountType ?? { $in: ['Debit', 'Credit'] as const },
        ...(selectedBankId !== undefined ? { bankId: selectedBankId } : {}),
        ...(search ? { description: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } : {}),
    };
    const periodFilter = from && to ? { date: { $gte: from, $lte: to } }
        : month !== undefined && year !== undefined ? { amountDateMonth: month, amountDateYear: year } : {};
    const periodCondition = from && to ? { $and: [{ $gte: ['$date', from] }, { $lte: ['$date', to] }] }
        : month !== undefined && year !== undefined ? { $and: [{ $eq: ['$amountDateMonth', month] }, { $eq: ['$amountDateYear', year] }] } : true;
    const filter = { ...baseFilter, ...periodFilter };
    const [entries, count, totals] = await Promise.all([
        userAmountModel.find(filter).select('amount amountType bankId bankName description date').sort({ date: -1, _id: -1 })
            .skip((page - 1) * limit).limit(limit).lean(),
        userAmountModel.countDocuments(filter),
        userAmountModel.aggregate<{
            _id: 'Debit' | 'Credit'; total: number; monthly: number;
        }>([
            { $match: baseFilter },
            { $group: {
                _id: '$amountType',
                total: { $sum: { $toDecimal: '$amount' } },
                monthly: { $sum: { $cond: [periodCondition, { $toDecimal: '$amount' }, 0] } },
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
        length: Math.ceil(count / limit),
        totalCount: count,
        userTotalDebit: [{ totalDebitAmount: debit?.total ?? 0 }],
        userTotalCredit: [{ totalCreditAmount: credit?.total ?? 0 }],
    });
}

export async function updateTransaction(req: Request, res: Response): Promise<void> {
    const { error: idError, value: id } = validateAmountId(req.params.id);
    if (idError) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }
    const { error, value } = validateAmount(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    const bank = await resolveBank(value.bankId, res.locals.userId);
    if (!bank) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }
    const result = await userAmountModel.updateOne(
        { _id: id, user: res.locals.userId },
        { $set: { ...amountFields(value), ...bank } },
        { runValidators: true },
    );
    if (result.matchedCount === 0) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }
    res.json({ Message: 'Data Updated Successfully' });
}

export async function deleteTransaction(req: Request, res: Response): Promise<void> {
    const { error, value } = validateAmountId(req.params.id);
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
