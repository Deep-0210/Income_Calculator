import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { amountFields, resolveBank } from '../Service/TransactionFields';
import { parseInput } from '../Utils/http';
import { validateAmount, validateAmountId, validatePagination } from '../Validation/ValidateAddAmount';
import { linkLegacyBanks } from './Bank';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function resolveBankFilter(
    bankId: string | undefined,
    user: Types.ObjectId,
): Promise<{ ok: true; value?: Types.ObjectId | null } | { ok: false }> {
    if (bankId === undefined) return { ok: true, value: undefined };
    if (bankId === 'none') return { ok: true, value: null };

    const bank = await bankModel.findOne({ _id: bankId, user }).select('_id').lean();
    if (!bank) return { ok: false };
    return { ok: true, value: bank._id };
}

function buildPeriodCriteria(params: { month?: number; year?: number; from?: string; to?: string }) {
    const { month, year, from, to } = params;

    if (from && to) {
        return {
            queryFilter: { date: { $gte: from, $lte: to } },
            aggregateCondition: { $and: [{ $gte: ['$date', from] }, { $lte: ['$date', to] }] },
        };
    }

    if (month !== undefined && year !== undefined) {
        return {
            queryFilter: { amountDateMonth: month, amountDateYear: year },
            aggregateCondition: { $and: [{ $eq: ['$amountDateMonth', month] }, { $eq: ['$amountDateYear', year] }] },
        };
    }

    return { queryFilter: {}, aggregateCondition: true };
}

export async function createTransaction(req: Request, res: Response): Promise<void> {
    const value = parseInput(validateAmount, req.body, res);
    if (!value) return;

    const bank = await resolveBank(value.bankId ?? null, res.locals.userId);
    if (!bank) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }

    await userAmountModel.create({
        user: res.locals.userId,
        ...amountFields(value),
        ...bank,
    });
    res.status(201).json({ Message: 'Data Added Successfully' });
}

export async function listTransactions(req: Request, res: Response): Promise<void> {
    const query = parseInput(validatePagination, req.query, res);
    if (!query) return;

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);

    const bankSelection = await resolveBankFilter(query.bankId, user);
    if (!bankSelection.ok) {
        res.status(400).json({ Message: 'Select a bank from your saved banks.' });
        return;
    }

    const { page, limit, amountType, search } = query;
    const baseFilter = {
        user,
        amountType: amountType ?? { $in: ['Debit', 'Credit'] as const },
        ...(bankSelection.value !== undefined ? { bankId: bankSelection.value } : {}),
        ...(search ? { description: new RegExp(escapeRegex(search), 'i') } : {}),
    };

    const { queryFilter, aggregateCondition } = buildPeriodCriteria(query);
    const filter = { ...baseFilter, ...queryFilter };

    const [entries, count, totals, overallTotals] = await Promise.all([
        userAmountModel
            .find(filter)
            .select('amount amountType bankId bankName description date')
            .sort({ date: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        userAmountModel.countDocuments(filter),
        userAmountModel.aggregate<{ _id: 'Debit' | 'Credit'; total: number; monthly: number }>([
            { $match: baseFilter },
            {
                $group: {
                    _id: '$amountType',
                    total: { $sum: { $toDecimal: '$amount' } },
                    monthly: { $sum: { $cond: [aggregateCondition, { $toDecimal: '$amount' }, 0] } },
                },
            },
            {
                $project: {
                    total: { $toDouble: { $round: ['$total', 2] } },
                    monthly: { $toDouble: { $round: ['$monthly', 2] } },
                },
            },
        ]),
        // Lifetime totals across all entries for this user, ignoring bank, type, search, and date filters.
        userAmountModel.aggregate<{ _id: 'Debit' | 'Credit'; total: number }>([
            { $match: { user } },
            {
                $group: {
                    _id: '$amountType',
                    total: { $sum: { $toDecimal: '$amount' } },
                },
            },
            {
                $project: {
                    total: { $toDouble: { $round: ['$total', 2] } },
                },
            },
        ]),
    ]);

    const debit = totals.find(total => total._id === 'Debit');
    const credit = totals.find(total => total._id === 'Credit');
    const overallDebit = overallTotals.find(total => total._id === 'Debit');
    const overallCredit = overallTotals.find(total => total._id === 'Credit');

    res.json({
        DebitData: [{ totalDebitAmount: debit?.monthly ?? 0 }],
        CreditData: [{ totalCreditAmount: credit?.monthly ?? 0 }],
        UserAllDAta: entries,
        length: Math.ceil(count / limit),
        totalCount: count,
        userTotalDebit: [{ totalDebitAmount: debit?.total ?? 0 }],
        userTotalCredit: [{ totalCreditAmount: credit?.total ?? 0 }],
        overallTotalDebit: overallDebit?.total ?? 0,
        overallTotalCredit: overallCredit?.total ?? 0,
    });
}

export async function updateTransaction(req: Request, res: Response): Promise<void> {
    const { error: idError, value: id } = validateAmountId(req.params.id);
    if (idError) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }

    const value = parseInput(validateAmount, req.body, res);
    if (!value) return;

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
    const { error, value: id } = validateAmountId(req.params.id);
    if (error) {
        res.status(400).json({ Message: 'Invalid record ID.' });
        return;
    }

    const result = await userAmountModel.deleteOne({ _id: id, user: res.locals.userId });
    if (result.deletedCount === 0) {
        res.status(404).json({ Message: 'Record not found.' });
        return;
    }

    res.json({ Message: 'Data Deleted Successfully' });
}
