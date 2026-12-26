import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { statementImportLockModel } from '../../Models/StatementImportLock';
import { isDuplicateKeyError } from '../../Utils/http';
import { BankScope, ImportError, importErrorName } from './types';

const LEASE_DURATION_MS = 120_000;

export interface ImportLease {
    _id: string;
    token: string;
}

/**
 * Acquires an exclusive, time-limited lock per (user, bank) so two imports
 * cannot modify the same bank's transactions concurrently.
 */
export async function acquireImportLease(scope: BankScope, importId: Types.ObjectId): Promise<ImportLease> {
    const _id = `${scope.user}:${scope.bankId}`;
    const token = randomUUID();
    const now = new Date();

    try {
        await statementImportLockModel.findOneAndUpdate(
            { _id, expiresAt: { $lte: now } },
            {
                $set: {
                    user: scope.user,
                    bankId: scope.bankId,
                    importId,
                    token,
                    expiresAt: new Date(now.getTime() + LEASE_DURATION_MS),
                },
            },
            { upsert: true },
        );
    } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const active = await statementImportLockModel.findById(_id).select('importId').lean();
        throw new ImportError(
            409,
            'IMPORT_IN_PROGRESS',
            'An import is already running for this bank.',
            active ? { importId: active.importId } : {},
        );
    }

    return { _id, token };
}

/** Extends the lease before writing a chunk; throws if another worker or TTL reclaimed it. */
export async function renewImportLease(lease: ImportLease): Promise<void> {
    const now = new Date();
    const result = await statementImportLockModel.updateOne(
        { ...lease, expiresAt: { $gt: now } },
        { $set: { expiresAt: new Date(now.getTime() + LEASE_DURATION_MS) } },
    );

    if (!result.matchedCount) {
        throw new ImportError(
            409,
            'IMPORT_LEASE_EXPIRED',
            'This import was interrupted. Open its result to retry unfinished rows.',
        );
    }
}

export async function releaseImportLease(lease: ImportLease): Promise<void> {
    try {
        await statementImportLockModel.deleteOne(lease);
    } catch (error) {
        // Expiration also releases the lease if MongoDB is unavailable during cleanup.
        console.warn('Statement import lease cleanup failed:', importErrorName(error));
    }
}

export async function isLeaseActive(
    user: Types.ObjectId,
    importId: Types.ObjectId,
    token?: string,
): Promise<boolean> {
    const lock = await statementImportLockModel.exists({
        user,
        importId,
        token,
        expiresAt: { $gt: new Date() },
    });
    return Boolean(lock);
}

export async function findActiveLeaseTokens(
    user: Types.ObjectId,
    importIds: Types.ObjectId[],
): Promise<Set<string>> {
    const activeLocks = await statementImportLockModel
        .find({ user, importId: { $in: importIds }, expiresAt: { $gt: new Date() } })
        .select('token')
        .lean();
    return new Set(activeLocks.map(lock => lock.token));
}
