import { userAmountModel } from '../../Models/Amount';
import { ImportJob, ImportSummary, ImportSummaryMinor, RowResult, StoredRow, statementImportModel } from '../../Models/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, normalizeCurrency, sumMinorUnits } from '../../Utils/currency';
import { amountFields } from '../TransactionFields';
import { ImportLease, renewImportLease } from './lease';
import { analyzeRows, findExactImportedRows, isPreviewStale } from './preview';
import { fromMinor, IMPORT_CHUNK_SIZE, ImportError, importErrorName, isRetryableRow } from './types';

export function summarizeJob(
    results: RowResult[],
    from: string,
    to: string,
    currency: CurrencyCode = DEFAULT_CURRENCY,
): { summary: ImportSummary; summaryMinor: ImportSummaryMinor } {
    const counts = { pending: 0, inserted: 0, already_imported: 0, failed: 0, needs_review: 0 };
    for (const row of results) counts[row.status]++;
    const summaryMinor = summarizeJobMinor(results, currency);

    return {
        summary: {
            submitted: results.length,
            inserted: counts.inserted,
            pending: counts.pending,
            alreadyImported: counts.already_imported,
            failed: counts.failed,
            needsReview: counts.needs_review,
            incomeAdded: fromMinor(summaryMinor.incomeAddedMinor, currency),
            expensesAdded: fromMinor(summaryMinor.expensesAddedMinor, currency),
            netAdded: fromMinor(summaryMinor.netAddedMinor, currency),
            from,
            to,
        },
        summaryMinor,
    };
}

export function summarizeJobMinor(
    results: RowResult[],
    currency: CurrencyCode = DEFAULT_CURRENCY,
): ImportSummaryMinor {
    const { credit, debit, net } = sumMinorUnits(results.filter(row => row.status === 'inserted'), currency);

    return {
        incomeAddedMinor: credit.toString(),
        expensesAddedMinor: debit.toString(),
        netAddedMinor: net.toString(),
    };
}

/**
 * Checks which candidate rows already exist in `userAmountModel`, updates `resultsById`,
 * and returns only the rows that were not found.
 */
export async function syncConfirmedRows(
    job: ImportJob,
    candidates: StoredRow[],
    resultsById: Map<string, RowResult>,
): Promise<StoredRow[]> {
    const currency = normalizeCurrency(job.currency);
    const exact = await findExactImportedRows({ user: job.user, bankId: job.bankId, currency }, candidates);
    const missing: StoredRow[] = [];

    for (const row of candidates) {
        const record = exact.get(row.importKey);
        if (!record) {
            missing.push(row);
            continue;
        }
        const result = resultsById.get(row.sourceRowId)!;
        result.status = record.importId?.equals(job._id) ? 'inserted' : 'already_imported';
        result.transactionId = record._id;
        result.reason = undefined;
    }

    return missing;
}

async function persistJobProgress(job: ImportJob, lease: ImportLease, finalize = false): Promise<void> {
    // Intermediate updates are fenced by the token. The lease was renewed just before the bulk write.
    if (finalize) await renewImportLease(lease);
    const currency = normalizeCurrency(job.currency);
    Object.assign(job, summarizeJob(job.rowResults, job.summary.from, job.summary.to, currency));

    if (finalize) {
        const hasUnfinished = job.summary.pending || job.summary.failed || job.summary.needsReview;
        job.status = hasUnfinished ? 'partial' : 'completed';
        if (job.status === 'completed') job.completedAt = new Date();
    }

    const updated = await statementImportModel.updateOne(
        { _id: job._id, user: job.user, processingToken: lease.token },
        {
            $set: {
                rowResults: job.rowResults,
                summary: job.summary,
                summaryMinor: job.summaryMinor,
                status: job.status,
                rows: job.rows,
                completedAt: job.completedAt,
            },
            ...(finalize && { $unset: { processingToken: '' } }),
        },
    );

    if (!updated.matchedCount) {
        throw new ImportError(
            409,
            'IMPORT_LEASE_EXPIRED',
            'This import was interrupted. Open its result to retry unfinished rows.',
        );
    }
}

async function filterRecoverableRows(
    job: ImportJob,
    pendingRows: StoredRow[],
    resultsById: Map<string, RowResult>,
): Promise<StoredRow[]> {
    if (!pendingRows.length) return [];

    // First, confirm any rows that were actually saved before the interruption.
    const unconfirmed = await syncConfirmedRows(job, pendingRows, resultsById);
    const currency = normalizeCurrency(job.currency);
    const preview = await analyzeRows({ user: job.user, bankId: job.bankId, currency }, unconfirmed, job.statementHash, job._id);

    const exactDuringPreview = unconfirmed.filter((_row, index) => preview[index].status === 'already_imported');
    if (exactDuringPreview.length) {
        await syncConfirmedRows(job, exactDuringPreview, resultsById);
    }

    return unconfirmed.filter((row, index) => {
        const result = resultsById.get(row.sourceRowId)!;
        if (!isRetryableRow(result)) return false;

        if (isPreviewStale(row, preview[index])) {
            result.status = 'needs_review';
            result.reason = 'IMPORT_PREVIEW_STALE';
            return false;
        }
        return true;
    });
}

/** Writes pending rows in batches of 100 and persists progress after each batch. */
export async function processImportJob(
    job: ImportJob,
    lease: ImportLease,
    isRecovery: boolean,
): Promise<ImportJob> {
    const currency = normalizeCurrency(job.currency);
    const resultsById = new Map(job.rowResults.map(row => [row.sourceRowId, row]));
    let pending = job.rows.filter(row => isRetryableRow(resultsById.get(row.sourceRowId)!));

    if (isRecovery) {
        pending = await filterRecoverableRows(job, pending, resultsById);
    }

    for (let i = 0; i < pending.length; i += IMPORT_CHUNK_SIZE) {
        const chunk = pending.slice(i, i + IMPORT_CHUNK_SIZE);
        const now = new Date();

        const operations = await Promise.all(chunk.map(async row => {
            const filter = { user: job.user, importBankId: job.bankId, importKey: row.importKey };
            const fields = {
                ...filter,
                ...amountFields(row, currency),
                bankId: job.bankId,
                bankName: job.bankName,
                importId: job._id,
                importStatementHash: job.statementHash,
                importSourceRowId: row.sourceRowId,
                importReference: row.reference || undefined,
                createdAt: now,
                updatedAt: now,
            };
            await new userAmountModel(fields).validate();
            return { updateOne: { filter, update: { $setOnInsert: fields }, upsert: true } };
        }));

        await renewImportLease(lease);
        try {
            await userAmountModel.bulkWrite(operations, { ordered: false, timestamps: false });
        } catch (error) {
            // A rejected or interrupted bulk write may still have persisted a subset of rows.
            const mongoCode = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number'
                && Number.isSafeInteger(error.code) ? error.code : undefined;
            console.warn('Statement import bulk write failed:', {
                importId: job._id.toHexString(),
                chunk: Math.floor(i / IMPORT_CHUNK_SIZE) + 1,
                error: importErrorName(error),
                ...(mongoCode !== undefined && { code: mongoCode }),
            });
        }

        const missing = await syncConfirmedRows(job, chunk, resultsById);
        for (const row of missing) {
            const result = resultsById.get(row.sourceRowId)!;
            result.status = 'failed';
            result.reason = 'IMPORT_WRITE_UNCONFIRMED';
        }

        await persistJobProgress(job, lease);
    }

    // Keep only unfinished rows stored on the job document once finished.
    job.rows = job.rows.filter(row => {
        const result = resultsById.get(row.sourceRowId)!;
        return isRetryableRow(result) || result.status === 'needs_review';
    });

    await persistJobProgress(job, lease, true);
    return job;
}
