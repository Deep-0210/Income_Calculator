import crypto from 'crypto';
import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { bankModel } from '../Models/Bank';
import { bankStatementMappingModel } from '../Models/BankStatementMapping';
import { isDuplicateKeyError, parseInput } from '../Utils/http';
import { validateAmountId } from '../Validation/ValidateAddAmount';
import { BankMappingInput, validateBankMapping } from '../Validation/ValidateBankMapping';

const MAX_MAPPINGS_PER_BANK = 20;
const SIGNATURE_BUCKET = 250;

function quantize(coordinate: number): number {
    return Math.round(coordinate / SIGNATURE_BUCKET);
}

/**
 * Derives a structural signature solely from sanitized column roles, presence of a header,
 * parser/schema versions, and bucketed normalized column positions.
 * The signature deduplicates saved mappings. The importer compares all returned mappings
 * using coordinate tolerance, including shifts that cross a signature bucket boundary.
 */
export function computeMappingSignature(input: BankMappingInput): string {
    const canonical = {
        schemaVersion: input.schemaVersion,
        parserId: input.parserId,
        parserVersion: input.parserVersion,
        hasHeader: input.hasHeader,
        columns: input.columns.map(column => ({
            role: column.role,
            xBucket: quantize(column.x),
            rightBucket: quantize(column.right),
        })),
    };
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function presentMapping(doc: {
    _id: unknown;
    bankId: unknown;
    schemaVersion: string;
    parserId: string;
    parserVersion: string;
    hasHeader: boolean;
    signature: string;
    columns: unknown[];
    mapping: Record<string, unknown>;
    createdAt?: Date;
    updatedAt?: Date;
}) {
    return {
        _id: String(doc._id),
        bankId: String(doc.bankId),
        schemaVersion: doc.schemaVersion,
        parserId: doc.parserId,
        parserVersion: doc.parserVersion,
        hasHeader: doc.hasHeader,
        signature: doc.signature,
        columns: doc.columns,
        mapping: doc.mapping,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };
}

async function resolveOwnedBank(req: Request, res: Response): Promise<Types.ObjectId | undefined> {
    const { error, value: id } = validateAmountId(req.params.id);
    if (error) {
        res.status(400).json({ Message: 'Invalid bank ID.' });
        return undefined;
    }
    const user: Types.ObjectId = res.locals.userId;
    const exists = await bankModel.exists({ _id: id, user });
    if (!exists) {
        res.status(404).json({ Message: 'Bank not found.' });
        return undefined;
    }
    return new Types.ObjectId(id);
}

export async function listBankMappings(req: Request, res: Response): Promise<void> {
    const bankId = await resolveOwnedBank(req, res);
    if (!bankId) return;

    const user: Types.ObjectId = res.locals.userId;
    const mappings = await bankStatementMappingModel
        .find({ user, bankId })
        .sort({ updatedAt: -1 })
        .lean();

    res.json(mappings.map(presentMapping));
}

export async function saveBankMapping(req: Request, res: Response): Promise<void> {
    const bankId = await resolveOwnedBank(req, res);
    if (!bankId) return;

    const body = parseInput(validateBankMapping, req.body, res);
    if (!body) return;

    const user: Types.ObjectId = res.locals.userId;
    const signature = computeMappingSignature(body);
    const existing = await bankStatementMappingModel.findOne({ user, bankId, signature }).select('_id').lean();
    if (!existing) {
        const count = await bankStatementMappingModel.countDocuments({ user, bankId });
        if (count >= MAX_MAPPINGS_PER_BANK) {
            res.status(409).json({ Message: `You can save at most ${MAX_MAPPINGS_PER_BANK} column mappings per bank.` });
            return;
        }
    }

    const saved = await bankStatementMappingModel.findOneAndUpdate(
        { user, bankId, signature },
        {
            $set: {
                user,
                bankId,
                schemaVersion: body.schemaVersion,
                parserId: body.parserId,
                parserVersion: body.parserVersion,
                hasHeader: body.hasHeader,
                signature,
                columns: body.columns,
                mapping: body.mapping,
            },
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
    ).lean();

    res.status(existing ? 200 : 201).json(presentMapping(saved!));
}

export async function replaceBankMapping(req: Request, res: Response): Promise<void> {
    const bankId = await resolveOwnedBank(req, res);
    if (!bankId) return;

    const { error: idError, value: mappingId } = validateAmountId(req.params.mappingId);
    if (idError) {
        res.status(400).json({ Message: 'Invalid mapping ID.' });
        return;
    }

    const body = parseInput(validateBankMapping, req.body, res);
    if (!body) return;

    const user: Types.ObjectId = res.locals.userId;
    const signature = computeMappingSignature(body);

    let updated;
    try {
        updated = await bankStatementMappingModel.findOneAndUpdate(
            { _id: mappingId, user, bankId },
            {
                $set: {
                    schemaVersion: body.schemaVersion,
                    parserId: body.parserId,
                    parserVersion: body.parserVersion,
                    hasHeader: body.hasHeader,
                    signature,
                    columns: body.columns,
                    mapping: body.mapping,
                },
            },
            { returnDocument: 'after', runValidators: true },
        ).lean();
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        res.status(409).json({ Message: 'Another saved mapping already matches this table layout.' });
        return;
    }

    if (!updated) {
        res.status(404).json({ Message: 'Saved mapping not found.' });
        return;
    }

    res.json(presentMapping(updated));
}

export async function deleteBankMapping(req: Request, res: Response): Promise<void> {
    const bankId = await resolveOwnedBank(req, res);
    if (!bankId) return;

    const { error: idError, value: mappingId } = validateAmountId(req.params.mappingId);
    if (idError) {
        res.status(400).json({ Message: 'Invalid mapping ID.' });
        return;
    }

    const user: Types.ObjectId = res.locals.userId;
    const result = await bankStatementMappingModel.deleteOne({ _id: mappingId, user, bankId });
    if (result.deletedCount === 0) {
        res.status(404).json({ Message: 'Saved mapping not found.' });
        return;
    }

    res.json({ Message: 'Saved mapping deleted.' });
}
