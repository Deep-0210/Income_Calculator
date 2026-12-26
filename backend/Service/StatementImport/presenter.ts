import { ImportJob } from '../../Models/StatementImport';
import { normalizeCurrency } from '../../Utils/currency';
import { isLeaseActive } from './lease';
import { summarizeJob, summarizeJobMinor, syncConfirmedRows } from './processor';
import { isRetryableRow, JobView } from './types';

export function formatHistoryItem(job: ImportJob) {
    const { submitted, inserted, alreadyImported, pending, failed, needsReview } = job.summary;
    return {
        importId: job._id,
        requestId: job.requestId,
        bankId: job.bankId,
        bankName: job.bankName,
        currency: normalizeCurrency(job.currency),
        status: job.status,
        statementFrom: job.statementFrom,
        statementTo: job.statementTo,
        submitted,
        inserted,
        alreadyImported,
        pending,
        failed,
        needsReview,
        createdAt: job.createdAt,
        completedAt: job.completedAt,
    };
}

export function formatJobResult(job: JobView) {
    const message = job.status === 'completed'
        ? 'Bank statement import completed.'
        : job.status === 'processing'
            ? 'The bank statement import is processing.'
            : 'Some transactions need attention.';

    const pendingInputs = new Map(job.rows.map(row => [row.sourceRowId, row]));

    return {
        ...formatHistoryItem(job),
        Message: message,
        summary: job.summary,
        summaryMinor: job.summaryMinor ?? summarizeJobMinor(job.rowResults, normalizeCurrency(job.currency)),
        retryable: job.status === 'partial' && (Boolean(job.interrupted) || job.rowResults.some(isRetryableRow)),
        statementHash: job.statementHash,
        parserId: job.parserId,
        parserVersion: job.parserVersion,
        currency: job.currency,
        rows: job.rowResults.map(({ sourceRowId, status, transactionId, reason }) => {
            const row = pendingInputs.get(sourceRowId);
            const needsInput = status === 'failed' || status === 'pending' || status === 'needs_review';
            const input = row && needsInput
                ? {
                    sourceRowId,
                    amountDate: row.amountDate,
                    amount: row.amount,
                    amountType: row.amountType,
                    description: row.description,
                    reference: row.reference,
                }
                : undefined;
            return { sourceRowId, status, transactionId, reason, input };
        }),
    };
}

/**
 * If a job is marked `processing` but its worker lease has expired, reconciles
 * any rows that actually landed in MongoDB and reports the job as interrupted/partial.
 */
export async function refreshJobStatus(job: JobView): Promise<JobView> {
    if (job.status !== 'processing') return job;

    const active = await isLeaseActive(job.user, job._id, job.processingToken);
    if (active) return job;

    job.status = 'partial';
    job.interrupted = true;

    const resultsById = new Map(job.rowResults.map(row => [row.sourceRowId, row]));
    const pending = job.rows.filter(row => isRetryableRow(resultsById.get(row.sourceRowId)!));
    const missing = await syncConfirmedRows(job, pending, resultsById);

    for (const row of missing) {
        const result = resultsById.get(row.sourceRowId)!;
        result.status = 'failed';
        result.reason = 'IMPORT_INTERRUPTED';
    }

    const currency = normalizeCurrency(job.currency);
    job.summary = summarizeJob(job.rowResults, job.summary.from, job.summary.to, currency);
    job.summaryMinor = summarizeJobMinor(job.rowResults, currency);
    return job;
}
