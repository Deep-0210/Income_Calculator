import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { bankModel } from '../Models/Bank';
import { userAmountModel } from '../Models/Amount';
import { bankNameSchema, validateBank } from '../Validation/ValidateBank';

function isDuplicate(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

// Link bank names stored before the bank list was introduced. The update is scoped to each
// user, preserves existing transaction data, and can safely be repeated during concurrent requests.
export async function linkLegacyBanks(user: Types.ObjectId): Promise<void> {
    const names = await userAmountModel.distinct('bankName', { user, bankId: null, bankName: { $ne: '' } });
    for (const storedName of names) {
        const { error, value: name } = bankNameSchema.validate(storedName);
        if (error) continue;
        const nameKey = name.toLowerCase();
        const filter = { user, nameKey };
        let bank;
        try {
            bank = await bankModel.findOneAndUpdate(filter, { $setOnInsert: { user, name, nameKey } }, { upsert: true, returnDocument: 'after', runValidators: true });
        } catch (error) {
            if (!isDuplicate(error)) throw error;
            bank = await bankModel.findOne(filter);
        }
        if (bank) {
            await userAmountModel.updateMany({ user, bankId: null, bankName: storedName }, { $set: { bankId: bank._id } }, { timestamps: false });
        }
    }
}

export async function listBanks(_req: Request, res: Response): Promise<void> {
    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);
    const banks = await bankModel.find({ user }).select('name').sort({ nameKey: 1 }).lean();
    res.json(banks);
}

export async function createBank(req: Request, res: Response): Promise<void> {
    const { error, value } = validateBank(req.body);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return;
    }
    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);
    try {
        const bank = await bankModel.create({ user, name: value.name, nameKey: value.name.toLowerCase() });
        res.status(201).json({ _id: bank._id, name: bank.name });
    } catch (error) {
        if (!isDuplicate(error)) throw error;
        res.status(409).json({ Message: 'A bank with this name already exists.' });
    }
}
