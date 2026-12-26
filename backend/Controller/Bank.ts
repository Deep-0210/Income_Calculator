import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { bankNameSchema, validateBank } from '../Validation/ValidateBank';

/**
 * Links transaction `bankName` values created before the `bank` collection existed.
 * Scoped per user and safe to run concurrently.
 */
export async function linkLegacyBanks(user: Types.ObjectId): Promise<void> {
    const legacyNames = await userAmountModel.distinct('bankName', {
        user,
        bankId: null,
        bankName: { $ne: '' },
    });

    for (const storedName of legacyNames) {
        const { error, value: name } = bankNameSchema.validate(storedName);
        if (error) continue;

        const nameKey = name.toLowerCase();
        const filter = { user, nameKey };
        let bank;

        try {
            bank = await bankModel.findOneAndUpdate(
                filter,
                { $setOnInsert: { user, name, nameKey } },
                { upsert: true, returnDocument: 'after', runValidators: true },
            );
        } catch (err) {
            if (!isDuplicateKeyError(err)) throw err;
            bank = await bankModel.findOne(filter);
        }

        if (bank) {
            await userAmountModel.updateMany(
                { user, bankId: null, bankName: storedName },
                { $set: { bankId: bank._id } },
                { timestamps: false },
            );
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
    const body = parseInput(validateBank, req.body, res);
    if (!body) return;

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);

    try {
        const bank = await bankModel.create({
            user,
            name: body.name,
            nameKey: body.name.toLowerCase(),
        });
        res.status(201).json({ _id: bank._id, name: bank.name });
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        res.status(409).json({ Message: 'A bank with this name already exists.' });
    }
}
