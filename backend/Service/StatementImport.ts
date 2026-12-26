import { Types } from 'mongoose';
import { ImportJob, RowResult, StoredRow, statementImportModel } from '../Models/StatementImport';
import { isDuplicateKeyError } from '../Utils/http';
import { ImportEnvelope, ImportRequest, ImportRow } from '../Validation/ValidateStatementImport';
import {
    acquireImportLease,
    findActiveLeaseTokens,
    ImportLease,
    releaseImportLease,
    renewImportLease,
} from './StatementImport/lease';
import { formatHistoryItem, formatJobResult, refreshJobStatus } from './StatementImport/presenter';
import { analyzeRows, isPreviewStale, requireOwnedBank, splitAndValidateRows } from './StatementImport/preview';
import { processImportJob, summarizeJob, summarizeJobMinor } from './StatementImport/processor';
import { fromMinor, ImportError, isRetryableRow, PreviewRow, sha256Json, toMinor } from './StatementImport/types';
import { CurrencyCode } from '../Utils/currency';

export { ImportError, PreviewRow };

function buildRequestDigest(envelope: ImportEnvelope, rows: StoredRow[]): string {
    const canonicalRows = [...rows]
        .sort((a, b) => a.sourceRowId.localeCompare(b.sourceRowId))
        .map(row => [
            row.sourceRowId,
            row.amountDate,
            row.amountType,
            row.amountMinor ? Number(row.amountMinor) : toMinor(row.amount, envelope.currency),
            row.description,
            row.reference ?? '',
            Boolean(row.allowPossibleDuplicate),
            row.acknowledgedMatchHash ?? '',
        ]);
    return sha256Json([envelope, canonicalRows]);
}

async function replayExistingImport(job: ImportJob, requestDigest: string) {
    if (job.requestDigest !== requestDigest) {
        throw new ImportError(
            409,
            'IMPORT_REQUEST_CONFLICT',
            'This request ID has already been used for a different selection.',
        );
    }
    const current = await refreshJobStatus(job);
    return {
        status: current.status === 'processing' ? 202 : 200,
        result: formatJobResult(current),
    };
}

async function requireImportJob(user: Types.ObjectId, id: string): Promise<ImportJob> {
    const job = await statementImportModel.findOne({ _id: id, user }).lean();
    if (!job) {
        throw new ImportError(404, 'IMPORT_NOT_FOUND', 'This import is unavailable.');
    }
    return job;
}

export async function previewImport(user: Types.ObjectId, request: ImportRequest) {
    const bank = await requireOwnedBank(user, request.bankId, request.currency);
    const { valid, invalid } = splitAndValidateRows(request, false);
    const analyzed = await analyzeRows({ user, bankId: bank._id, currency: bank.currency }, valid, request.statementHash);

    // Preserve the original row order from the request.
    const byId = new Map([...analyzed, ...invalid].map(row => [row.sourceRowId, row]));
    const rows = request.rows.map(raw => byId.get((raw as ImportRow).sourceRowId)!);

    const incomeMinor = valid.reduce((sum, row) => sum + (row.amountType === 'Credit' ? toMinor(row.amount, bank.currency) : 0), 0);
    const expensesMinor = valid.reduce((sum, row) => sum + (row.amountType === 'Debit' ? toMinor(row.amount, bank.currency) : 0), 0);
    const netMinor = incomeMinor - expensesMinor;

    return {
        bankId: bank._id,
        bankName: bank.name,
        currency: bank.currency,
        rows,
        summary: {
            submitted: rows.length,
            ready: analyzed.filter(row => row.status === 'ready').length,
            possibleDuplicates: analyzed.filter(row => row.status === 'possible_duplicate').length,
            alreadyImported: analyzed.filter(row => row.status === 'already_imported').length,
            invalid: rows.filter(row => row.status === 'invalid').length,
            income: fromMinor(incomeMinor, bank.currency),
            expenses: fromMinor(expensesMinor, bank.currency),
            net: fromMinor(netMinor, bank.currency),
        },
        summaryMinor: {
            incomeMinor: String(incomeMinor),
            expensesMinor: String(expensesMinor),
            netMinor: String(netMinor),
        },
    };
}

export async function confirmImport(user: Types.ObjectId, request: ImportRequest) {
    const { valid: rows, invalid } = splitAndValidateRows(request, true);
    if (invalid.length) {
        throw new ImportError(400, 'IMPORT_INVALID_ROWS', 'Correct the selected transactions and try again.', { rows: invalid });
    }

    const { bankId, statementHash, parserId, parserVersion, currency, statementFrom, statementTo, requestId } = request;
    const envelope: ImportEnvelope = { bankId, statementHash, parserId, parserVersion, currency, statementFrom, statementTo };
    const requestDigest = buildRequestDigest(envelope, rows);
    const idempotencyKey = { user, requestId };

    // Return the existing job if this requestId was already submitted.
    const existing = await statementImportModel.findOne(idempotencyKey).lean();
    if (existing) return replayExistingImport(existing, requestDigest);

    const bank = await requireOwnedBank(user, bankId, currency);
    const scope = { user, bankId: bank._id, currency: bank.currency as CurrencyCode };
    const importId = new Types.ObjectId();

    let lease: ImportLease;
    try {
        lease = await acquireImportLease(scope, importId);
    } catch (error) {
        const racing = await statementImportModel.findOne(idempotencyKey).lean();
        if (racing) return replayExistingImport(racing, requestDigest);
        throw error;
    }

    try {
        const racing = await statementImportModel.findOne(idempotencyKey).lean();
        if (racing) return replayExistingImport(racing, requestDigest);

        const preview = await analyzeRows(scope, rows, request.statementHash);
        const staleRows = preview.filter((result, index) => isPreviewStale(rows[index], result));
        if (staleRows.length) {
            throw new ImportError(409, 'IMPORT_PREVIEW_STALE', 'Matching transactions have changed. Review the affected rows.', { rows: staleRows });
        }

        const rowResults: RowResult[] = rows.map((row, index) => {
            const match = preview[index];
            return {
                sourceRowId: row.sourceRowId,
                importKey: row.importKey,
                amount: row.amount,
                amountMinor: row.amountMinor ?? String(toMinor(row.amount, bank.currency)),
                amountType: row.amountType,
                status: match.status === 'already_imported' ? 'already_imported' : 'pending',
                transactionId: match.transactionId ? new Types.ObjectId(match.transactionId) : undefined,
            };
        });

        const sortedDates = rows.map(row => row.amountDate).sort();
        await renewImportLease(lease);

        let job: ImportJob;
        try {
            const created = await statementImportModel.create({
                ...envelope,
                ...scope,
                _id: importId,
                bankName: bank.name,
                requestId,
                requestDigest,
                status: 'processing',
                processingToken: lease.token,
                rows,
                rowResults,
                summary: summarizeJob(rowResults, sortedDates[0], sortedDates[sortedDates.length - 1], bank.currency),
                summaryMinor: summarizeJobMinor(rowResults, bank.currency),
            });
            job = created.toObject();
        } catch (error) {
            if (!isDuplicateKeyError(error)) throw error;
            const concurrent = await statementImportModel.findOne(idempotencyKey).lean();
            if (!concurrent) throw error;
            return replayExistingImport(concurrent, requestDigest);
        }

        const current = await processImportJob(job, lease, false);
        return {
            status: current.status === 'completed' ? 201 : 200,
            result: formatJobResult(current),
        };
    } finally {
        await releaseImportLease(lease);
    }
}

export async function importStatus(user: Types.ObjectId, id: string) {
    const job = await requireImportJob(user, id);
    return formatJobResult(await refreshJobStatus(job));
}

export async function retryImport(user: Types.ObjectId, id: string) {
    const job = await requireImportJob(user, id);
    await requireOwnedBank(user, job.bankId.toString());

    const nothingToRetry = job.status === 'completed' || (job.status === 'partial' && !job.rowResults.some(isRetryableRow));
    if (nothingToRetry) {
        return formatJobResult(await refreshJobStatus(job));
    }

    const lease = await acquireImportLease(job, job._id);
    try {
        const current = await statementImportModel.findOneAndUpdate(
            { _id: job._id, user, status: { $ne: 'completed' } },
            { $set: { processingToken: lease.token, status: 'processing' } },
            { returnDocument: 'after' },
        ).lean();

        if (!current) return formatJobResult(await requireImportJob(user, id));
        return formatJobResult(await processImportJob(current, lease, true));
    } finally {
        await releaseImportLease(lease);
    }
}

export async function importHistory(user: Types.ObjectId, page: number, limit: number, requestId?: string) {
    const filter = { user, ...(requestId && { requestId }) };
    const [jobs, totalCount] = await Promise.all([
        statementImportModel
            .find(filter)
            .select('-rows -rowResults -requestDigest -statementHash')
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
        statementImportModel.countDocuments(filter),
    ]);

    const processingJobs = jobs.filter(job => job.status === 'processing');
    if (processingJobs.length) {
        const activeTokens = await findActiveLeaseTokens(user, processingJobs.map(job => job._id));
        for (const job of processingJobs) {
            if (!job.processingToken || !activeTokens.has(job.processingToken)) {
                job.status = 'partial';
            }
        }
    }

    return {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
        imports: jobs.map(formatHistoryItem),
    };
}
