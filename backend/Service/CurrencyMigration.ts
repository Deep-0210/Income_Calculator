import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { statementImportModel } from '../Models/StatementImport';
import {
    CurrencyCode,
    DEFAULT_CURRENCY,
    exactMinorUnits,
    fromMinorUnits,
    normalizeCurrency,
    sumMinorUnits,
    toMinorUnitString,
} from '../Utils/currency';

export interface CurrencyTotalsAudit {
    banksTotal: number;
    banksMissingCurrency: number;
    amountsTotal: number;
    amountsMissingFields: number;
    byCurrency: Record<string, {
        creditMinor: string;
        debitMinor: string;
        netMinor: string;
        count: number;
    }>;
}

export async function auditCurrencyTotals(userId?: Types.ObjectId): Promise<CurrencyTotalsAudit> {
    const bankMatch = userId ? { user: userId } : {};
    const amountMatch = userId ? { user: userId } : {};

    const [banksTotal, banksMissingCurrency, allAmounts] = await Promise.all([
        bankModel.countDocuments(bankMatch),
        bankModel.countDocuments({
            ...bankMatch,
            $or: [{ currency: { $exists: false } }, { currency: null }],
        }),
        userAmountModel.find(amountMatch).select('amount currency amountMinor amountType').lean(),
    ]);

    let amountsMissingFields = 0;
    const totals = new Map<CurrencyCode, { credit: bigint; debit: bigint; count: number }>();

    for (const entry of allAmounts) {
        if (!entry.currency || !entry.amountMinor) amountsMissingFields++;
        const currency = normalizeCurrency(entry.currency);
        const minor = exactMinorUnits(entry.amount, entry.amountMinor, currency);
        const bucket = totals.get(currency) ?? { credit: 0n, debit: 0n, count: 0 };
        bucket.count++;
        if (entry.amountType === 'Credit') bucket.credit += minor;
        else bucket.debit += minor;
        totals.set(currency, bucket);
    }

    const byCurrency: CurrencyTotalsAudit['byCurrency'] = {};
    for (const [currency, stats] of [...totals.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        byCurrency[currency] = {
            creditMinor: stats.credit.toString(),
            debitMinor: stats.debit.toString(),
            netMinor: (stats.credit - stats.debit).toString(),
            count: stats.count,
        };
    }

    return {
        banksTotal,
        banksMissingCurrency,
        amountsTotal: allAmounts.length,
        amountsMissingFields,
        byCurrency,
    };
}

export interface MigrationOptions {
    defaultCurrency?: CurrencyCode;
    batchSize?: number;
    stopAfterBatches?: number;
    userId?: Types.ObjectId;
}

export interface MigrationResult {
    completed: boolean;
    batchesProcessed: number;
    banksUpdated: number;
    amountsUpdated: number;
    importsUpdated: number;
}

/**
 * Idempotently backfills legacy INR currency and integer minor-unit fields in repeatable batches.
 * Preserves existing importKey, requestId, requestDigest, and statementHash values.
 */
export async function migrateLegacyCurrencyData(options: MigrationOptions = {}): Promise<MigrationResult> {
    const defaultCurrency = options.defaultCurrency ?? DEFAULT_CURRENCY;
    const batchSize = Math.max(1, Math.min(1000, options.batchSize ?? 100));
    const userScope = options.userId ? { user: options.userId } : {};
    const missingBankCurrency = { ...userScope, currency: null };
    const missingAmountFields = { ...userScope, $or: [{ currency: null }, { amountMinor: null }] };

    let batchesProcessed = 0;
    let banksUpdated = 0;
    let amountsUpdated = 0;
    let importsUpdated = 0;
    let stoppedEarly = false;

    const shouldStop = () => (
        options.stopAfterBatches !== undefined && batchesProcessed >= options.stopAfterBatches
    );

    // 1. Backfill banks missing currency
    while (!shouldStop()) {
        const batch = await bankModel.find(missingBankCurrency).select('_id').limit(batchSize).lean();
        if (!batch.length) break;

        batchesProcessed++;
        const ops = batch.map(doc => ({
            updateOne: {
                filter: { ...missingBankCurrency, _id: doc._id },
                update: { $set: { currency: defaultCurrency, currencyBackfilled: true } },
            },
        }));
        const result = await bankModel.bulkWrite(ops, { ordered: false, timestamps: false });
        banksUpdated += result.modifiedCount;
    }

    if (shouldStop()) stoppedEarly = true;

    // 2. Backfill transactions missing currency or amountMinor
    while (!stoppedEarly && !shouldStop()) {
        const batch = await userAmountModel.find(missingAmountFields)
            .select('_id amount currency amountMinor').limit(batchSize).lean();
        if (!batch.length) break;

        batchesProcessed++;
        const ops = batch.map(doc => {
            const currency = normalizeCurrency(doc.currency ?? defaultCurrency);
            const amountMinor = doc.amountMinor ?? toMinorUnitString(doc.amount, currency);
            const currencyBackfilledField = doc.currency ? 'amountMinor' : doc.amountMinor ? 'currency' : undefined;
            return {
                updateOne: {
                    filter: { ...userScope, _id: doc._id, amount: doc.amount, currency: doc.currency ?? null, amountMinor: doc.amountMinor ?? null },
                    update: {
                        $set: {
                            currency,
                            amountMinor,
                            currencyBackfilled: !doc.currency || !doc.amountMinor,
                            currencyBackfilledField,
                        },
                    },
                },
            };
        });
        const result = await userAmountModel.bulkWrite(ops, { ordered: false, timestamps: false });
        amountsUpdated += result.modifiedCount;
    }

    if (shouldStop()) stoppedEarly = true;

    // 3. Backfill historical import job minor-unit fields without changing digests or keys
    while (!stoppedEarly && !shouldStop()) {
        const batch = await statementImportModel.find({
            ...userScope,
            'summaryMinor.incomeAddedMinor': { $exists: false },
        }).select('_id currency rowResults summary').limit(batchSize).lean();
        if (!batch.length) break;

        batchesProcessed++;
        const ops = batch.map(doc => {
            const currency = normalizeCurrency(doc.currency ?? defaultCurrency);
            const rowResults = doc.rowResults.map(row => ({
                ...row, amountMinor: row.amountMinor ?? toMinorUnitString(row.amount, currency),
            }));
            const { credit, debit, net } = sumMinorUnits(rowResults.filter(row => row.status === 'inserted'), currency);

            return {
                updateOne: {
                    filter: { ...userScope, _id: doc._id, 'summaryMinor.incomeAddedMinor': { $exists: false } },
                    update: {
                        $set: {
                            currency,
                            rowResults,
                            summary: {
                                ...doc.summary,
                                incomeAdded: fromMinorUnits(credit, currency),
                                expensesAdded: fromMinorUnits(debit, currency),
                                netAdded: fromMinorUnits(net, currency),
                            },
                            summaryMinor: {
                                incomeAddedMinor: credit.toString(),
                                expensesAddedMinor: debit.toString(),
                                netAddedMinor: net.toString(),
                            },
                        },
                    },
                },
            };
        });
        const result = await statementImportModel.bulkWrite(ops, { ordered: false, timestamps: false });
        importsUpdated += result.modifiedCount;
    }

    const remaining = shouldStop()
        ? (
            await bankModel.exists(missingBankCurrency)
            || await userAmountModel.exists(missingAmountFields)
            || await statementImportModel.exists({ ...userScope, 'summaryMinor.incomeAddedMinor': { $exists: false } })
        )
        : null;

    return {
        completed: !remaining,
        batchesProcessed,
        banksUpdated,
        amountsUpdated,
        importsUpdated,
    };
}

/**
 * Reverses backfilled currency/amountMinor fields added by `migrateLegacyCurrencyData`
 * so legacy-only schemas can be restored cleanly without touching native multi-currency rows.
 */
export async function rollbackCurrencyMigration(userId?: Types.ObjectId): Promise<{
    banksRolledBack: number;
    amountsRolledBack: number;
}> {
    const userScope = userId ? { user: userId } : {};

    const [bankResult, amountResult] = await Promise.all([
        bankModel.updateMany(
            { ...userScope, currencyBackfilled: true },
            { $unset: { currency: '', currencyBackfilled: '' } },
            { timestamps: false },
        ),
        userAmountModel.bulkWrite([
            // Old migration runs only recorded the boolean and rolled back both fields.
            { updateMany: {
                filter: { ...userScope, currencyBackfilled: true, currencyBackfilledField: null },
                update: { $unset: { currency: '', amountMinor: '', currencyBackfilled: '', currencyBackfilledField: '' } },
            } },
            ...(['currency', 'amountMinor'] as const).map(field => ({ updateMany: {
                filter: { ...userScope, currencyBackfilled: true, currencyBackfilledField: field },
                update: { $unset: { [field]: '', currencyBackfilled: '', currencyBackfilledField: '' } },
            } })),
        ], { ordered: false, timestamps: false }),
    ]);

    return {
        banksRolledBack: bankResult.modifiedCount,
        amountsRolledBack: amountResult.modifiedCount,
    };
}
