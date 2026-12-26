import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { statementImportLockModel } from '../Models/StatementImportLock';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { validateAmountId } from '../Validation/ValidateAddAmount';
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

export async function updateBank(req: Request, res: Response): Promise<void> {
    const { error: idError, value: id } = validateAmountId(req.params.id);
    if (idError) {
        res.status(400).json({ Message: 'Invalid bank ID.' });
        return;
    }

    const body = parseInput(validateBank, req.body, res);
    if (!body) return;

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);

    let updated;
    try {
        updated = await bankModel.findOneAndUpdate(
            { _id: id, user },
            { $set: { name: body.name, nameKey: body.name.toLowerCase() } },
            { returnDocument: 'after', runValidators: true },
        );
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        res.status(409).json({ Message: 'A bank with this name already exists.' });
        return;
    }

    if (!updated) {
        res.status(404).json({ Message: 'Bank not found.' });
        return;
    }

    await userAmountModel.updateMany(
        { user, bankId: updated._id },
        { $set: { bankName: updated.name } },
        { timestamps: false },
    );

    res.json({ _id: updated._id, name: updated.name });
}

export async function deleteBank(req: Request, res: Response): Promise<void> {
    const { error: idError, value: id } = validateAmountId(req.params.id);
    if (idError) {
        res.status(400).json({ Message: 'Invalid bank ID.' });
        return;
    }

    const user: Types.ObjectId = res.locals.userId;
    await linkLegacyBanks(user);

    const activeImport = await statementImportLockModel.exists({
        user,
        bankId: id,
        expiresAt: { $gt: new Date() },
    });
    if (activeImport) {
        res.status(409).json({ Message: 'An import is currently running for this bank. Wait for it to finish before deleting it.' });
        return;
    }

    const result = await bankModel.deleteOne({ _id: id, user });
    if (result.deletedCount === 0) {
        res.status(404).json({ Message: 'Bank not found.' });
        return;
    }

    // Clear both bankId and bankName so linkLegacyBanks does not recreate the deleted bank.
    await userAmountModel.updateMany(
        { user, bankId: id },
        { $set: { bankId: null, bankName: '' } },
        { timestamps: false },
    );

    res.json({ Message: 'Bank deleted.' });
}
