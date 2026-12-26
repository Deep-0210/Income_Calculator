import { createHash, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { userAmountModel } from '../Models/Amount';
import { ImportJob, ImportSummary, RowResult, StoredRow, statementImportModel } from '../Models/StatementImport';
import { statementImportLockModel } from '../Models/StatementImportLock';
import { ImportEnvelope, ImportRequest, ImportRow, RowIssue, validateImportRow } from '../Validation/ValidateStatementImport';
import { amountFields, ownedBank } from './TransactionFields';

export interface PreviewRow {
    sourceRowId: string;
    status: 'ready' | 'possible_duplicate' | 'already_imported' | 'invalid';
    selectedByDefault: boolean;
    issues: RowIssue[];
    matches: Match[];
    matchCount?: number;
    matchHash?: string;
    transactionId?: string;
}

interface Match {
    transactionId: string;
    amountDate: string;
    amountType: ImportRow['amountType'];
    amount: number;
    description: string;
    reference?: string;
}

type Scope = { user: Types.ObjectId; bankId: Types.ObjectId };
type JobView = ImportJob & { interrupted?: boolean };
const chunkSize = 100;
const leaseMs = 120_000;
const paise = (amount: number) => Math.round(amount * 100);
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const normalized = (value?: string | null) => (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const rowKey = (row: ImportRow) => JSON.stringify([row.amountDate, row.amountType, paise(row.amount)]);
const retryableRow = (row: RowResult) => row.status === 'failed' || row.status === 'pending';
const duplicateKey = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

export class ImportError extends Error {
    constructor(readonly status: number, readonly code: string, message: string, readonly details: object = {}) {
        super(message);
    }
}

function splitRows(request: ImportRequest, confirm: boolean) {
    const valid: StoredRow[] = [];
    const invalid: PreviewRow[] = [];
    for (const raw of request.rows) {
        const { error, value } = validateImportRow(raw, confirm);
        if (!error) {
            valid.push({ ...value, importKey: digest([request.statementHash, value.sourceRowId]) });
            continue;
        }
        const { sourceRowId } = raw as { sourceRowId: string };
        invalid.push({
            sourceRowId, status: 'invalid', selectedByDefault: false, matches: [],
            issues: error.details.map(issue => {
                const field = String(issue.path[0]);
                return {
                    field,
                    code: field === 'amount' ? 'INVALID_AMOUNT' : 'INVALID_ROW_FIELD',
                    message: field === 'amount' ? 'Enter a positive amount with up to two decimal places.' : issue.message,
                };
            }),
        });
    }
    return { valid, invalid };
}

async function requireBank(user: Types.ObjectId, bankId: string) {
    const bank = await ownedBank(bankId, user);
    if (!bank) throw new ImportError(404, 'IMPORT_BANK_NOT_FOUND', 'This saved bank is unavailable.');
    return bank;
}

async function findExact(scope: Scope, rows: StoredRow[]) {
    const found = await userAmountModel.find({
        user: scope.user, importBankId: scope.bankId,
        importKey: { $in: rows.map(row => row.importKey) },
    }).select('importKey importId').lean();
    return new Map(found.map(record => [record.importKey, record]));
}

async function resolvePreview(scope: Scope, rows: StoredRow[], excludeImportId?: Types.ObjectId): Promise<PreviewRow[]> {
    if (!rows.length) return [];
    const exact = await findExact(scope, rows);
    const buckets = new Map<string, StoredRow>();
    for (const row of rows) {
        if (!exact.has(row.importKey)) buckets.set(rowKey(row), row);
    }
    const candidates = [...buckets.values()];
    const matchesByKey = new Map<string, Match[]>();
    for (let i = 0; i < candidates.length; i += chunkSize) {
        const filter = candidates.slice(i, i + chunkSize).map(row => ({ date: row.amountDate, amount: row.amount, amountType: row.amountType }));
        const existing = await userAmountModel.find({
            user: scope.user,
            $and: [{ $or: [{ bankId: scope.bankId }, { importBankId: scope.bankId }] }, { $or: filter }],
            ...(excludeImportId && { importId: { $ne: excludeImportId } }),
        }).select('date amount amountType description importReference').sort({ _id: 1 }).lean();
        for (const record of existing) {
            const match: Match = {
                transactionId: record._id.toString(), amountDate: record.date, amountType: record.amountType,
                amount: record.amount, description: record.description ?? '', reference: record.importReference ?? undefined,
            };
            const key = rowKey({ ...match, sourceRowId: '' });
            const same = matchesByKey.get(key);
            if (same) same.push(match);
            else matchesByKey.set(key, [match]);
        }
    }

    return rows.map(row => {
        const base = { sourceRowId: row.sourceRowId, selectedByDefault: false, issues: [], matches: [] };
        const record = exact.get(row.importKey);
        if (record) return { ...base, status: 'already_imported', transactionId: record._id.toString() };
        const description = normalized(row.description);
        const reference = normalized(row.reference);
        const matches = (matchesByKey.get(rowKey(row)) ?? []).filter(match =>
            description === normalized(match.description)
            || Boolean(reference && reference === normalized(match.reference)));
        if (!matches.length) return { ...base, status: 'ready', selectedByDefault: true };
        return {
            ...base, status: 'possible_duplicate', matchCount: matches.length,
            matchHash: digest([scope.user.toString(), scope.bankId.toString(), rowKey(row), description, reference, matches.map(match => match.transactionId)]),
            matches: matches.slice(0, 5).map(match => ({ ...match, description: match.description.slice(0, 128) })),
        };
    });
}

export async function previewImport(user: Types.ObjectId, request: ImportRequest) {
    const bank = await requireBank(user, request.bankId);
    const { valid, invalid } = splitRows(request, false);
    const matches = await resolvePreview({ user, bankId: bank._id }, valid);
    const byId = new Map([...matches, ...invalid].map(row => [row.sourceRowId, row]));
    const rows = request.rows.map(raw => byId.get((raw as ImportRow).sourceRowId)!);
    const income = valid.reduce((sum, row) => sum + (row.amountType === 'Credit' ? paise(row.amount) : 0), 0);
    const expenses = valid.reduce((sum, row) => sum + (row.amountType === 'Debit' ? paise(row.amount) : 0), 0);
    return {
        bankId: bank._id, bankName: bank.name, rows,
        summary: {
            submitted: rows.length, ready: matches.filter(row => row.status === 'ready').length,
            possibleDuplicates: matches.filter(row => row.status === 'possible_duplicate').length,
            alreadyImported: matches.filter(row => row.status === 'already_imported').length,
            invalid: invalid.length, income: income / 100, expenses: expenses / 100, net: (income - expenses) / 100,
        },
    };
}

function summary(results: RowResult[], from: string, to: string): ImportSummary {
    const counts = { pending: 0, inserted: 0, already_imported: 0, failed: 0, needs_review: 0 };
    let income = 0;
    let expenses = 0;
    for (const row of results) {
        counts[row.status]++;
        if (row.status === 'inserted') {
            if (row.amountType === 'Credit') income += paise(row.amount);
            else expenses += paise(row.amount);
        }
    }
    return {
        submitted: results.length, inserted: counts.inserted, pending: counts.pending,
        alreadyImported: counts.already_imported, failed: counts.failed, needsReview: counts.needs_review,
        incomeAdded: income / 100, expensesAdded: expenses / 100, netAdded: (income - expenses) / 100, from, to,
    };
}

async function acquireLease(scope: Scope, importId: Types.ObjectId) {
    const _id = `${scope.user}:${scope.bankId}`;
    const token = randomUUID();
    try {
        await statementImportLockModel.findOneAndUpdate({ _id, expiresAt: { $lte: new Date() } }, {
            $set: { user: scope.user, bankId: scope.bankId, importId, token, expiresAt: new Date(Date.now() + leaseMs) },
        }, { upsert: true });
    } catch (error) {
        if (!duplicateKey(error)) throw error;
        const active = await statementImportLockModel.findById(_id).select('importId').lean();
        throw new ImportError(409, 'IMPORT_IN_PROGRESS', 'An import is already running for this bank.', active ? { importId: active.importId } : {});
    }
    return { _id, token };
}

type Lease = Awaited<ReturnType<typeof acquireLease>>;

async function renewLease(lease: Lease) {
    const now = new Date();
    const result = await statementImportLockModel.updateOne({ ...lease, expiresAt: { $gt: now } }, { $set: { expiresAt: new Date(now.getTime() + leaseMs) } });
    if (!result.matchedCount) throw new ImportError(409, 'IMPORT_LEASE_EXPIRED', 'This import was interrupted. Open its result to retry unfinished rows.');
}

async function persistProgress(job: ImportJob, lease: Lease, finalize = false) {
    await renewLease(lease);
    job.summary = summary(job.rowResults, job.summary.from, job.summary.to);
    if (finalize) {
        job.status = job.summary.pending || job.summary.failed || job.summary.needsReview ? 'partial' : 'completed';
        if (job.status === 'completed') job.completedAt = new Date();
    }
    const result = await statementImportModel.updateOne({ _id: job._id, user: job.user, processingToken: lease.token }, {
        $set: { rowResults: job.rowResults, summary: job.summary, status: job.status, rows: job.rows, completedAt: job.completedAt },
        ...(finalize && { $unset: { processingToken: '' } }),
    });
    if (!result.matchedCount) throw new ImportError(409, 'IMPORT_LEASE_EXPIRED', 'This import was interrupted. Open its result to retry unfinished rows.');
}

function isStale(row: StoredRow, result: PreviewRow) {
    if (result.status === 'possible_duplicate') return !row.allowPossibleDuplicate || row.acknowledgedMatchHash !== result.matchHash;
    return result.status === 'ready' && Boolean(row.allowPossibleDuplicate);
}

async function recordExact(job: ImportJob, candidates: StoredRow[], results: Map<string, RowResult>) {
    const exact = await findExact(job, candidates);
    for (const row of candidates) {
        const record = exact.get(row.importKey);
        if (!record) continue;
        Object.assign(results.get(row.sourceRowId)!, {
            status: record.importId?.equals(job._id) ? 'inserted' : 'already_imported',
            transactionId: record._id,
            reason: undefined,
        });
    }
    return candidates.filter(row => !exact.has(row.importKey));
}

async function processJob(job: ImportJob, lease: Lease, recovering: boolean) {
    const results = new Map(job.rowResults.map(row => [row.sourceRowId, row]));
    let pending = job.rows.filter(row => retryableRow(results.get(row.sourceRowId)!));
    if (recovering && pending.length) {
        pending = await recordExact(job, pending, results);
        const preview = await resolvePreview(job, pending, job._id);
        const exactDuringPreview = pending.filter((_row, index) => preview[index].status === 'already_imported');
        if (exactDuringPreview.length) await recordExact(job, exactDuringPreview, results);
        pending = pending.filter((row, index) => {
            const match = preview[index];
            const result = results.get(row.sourceRowId)!;
            if (!retryableRow(result)) return false;
            if (isStale(row, match)) {
                Object.assign(result, { status: 'needs_review', reason: 'IMPORT_PREVIEW_STALE' });
                return false;
            }
            return true;
        });
    }
    for (let i = 0; i < pending.length; i += chunkSize) {
        const chunk = pending.slice(i, i + chunkSize);
        const now = new Date();
        const operations = await Promise.all(chunk.map(async row => {
            const filter = { user: job.user, importBankId: job.bankId, importKey: row.importKey };
            const fields = {
                ...filter, ...amountFields(row), bankId: job.bankId, bankName: job.bankName,
                importId: job._id, importReference: row.reference || undefined, createdAt: now, updatedAt: now,
            };
            await new userAmountModel(fields).validate();
            return { updateOne: { filter, update: { $setOnInsert: fields }, upsert: true } };
        }));
        await renewLease(lease);
        try {
            await userAmountModel.bulkWrite(operations, { ordered: false, timestamps: false });
        } catch {
            // A rejected or interrupted bulk write can persist a subset of the operations.
        }
        const missing = await recordExact(job, chunk, results);
        for (const row of missing) Object.assign(results.get(row.sourceRowId)!, { status: 'failed', reason: 'IMPORT_WRITE_UNCONFIRMED' });
        await persistProgress(job, lease);
    }
    job.rows = job.rows.filter(row => {
        const result = results.get(row.sourceRowId)!;
        return retryableRow(result) || result.status === 'needs_review';
    });
    await persistProgress(job, lease, true);
    return job;
}

function historyItem(job: ImportJob) {
    const { submitted, inserted, alreadyImported, pending, failed, needsReview } = job.summary;
    return {
        importId: job._id, requestId: job.requestId, bankId: job.bankId, bankName: job.bankName,
        status: job.status, statementFrom: job.statementFrom, statementTo: job.statementTo,
        submitted, inserted, alreadyImported, pending, failed, needsReview,
        createdAt: job.createdAt, completedAt: job.completedAt,
    };
}

function formatResult(job: JobView) {
    const message = job.status === 'completed' ? 'Bank statement import completed.'
        : job.status === 'processing' ? 'The bank statement import is processing.'
        : 'Some transactions need attention.';
    const submitted = new Map(job.rows.map(row => [row.sourceRowId, row]));
    return {
        ...historyItem(job), Message: message, summary: job.summary,
        retryable: job.status === 'partial' && (Boolean(job.interrupted) || job.rowResults.some(retryableRow)),
        statementHash: job.statementHash, parserId: job.parserId, parserVersion: job.parserVersion, currency: job.currency,
        rows: job.rowResults.map(({ sourceRowId, status, transactionId, reason }) => {
            const row = submitted.get(sourceRowId);
            const input = row && (status === 'failed' || status === 'pending' || status === 'needs_review')
                ? { sourceRowId, amountDate: row.amountDate, amount: row.amount, amountType: row.amountType, description: row.description, reference: row.reference }
                : undefined;
            return { sourceRowId, status, transactionId, reason, input };
        }),
    };
}

async function readStatus(job: JobView) {
    if (job.status === 'processing' && !await statementImportLockModel.exists({
        user: job.user, importId: job._id, token: job.processingToken, expiresAt: { $gt: new Date() },
    })) {
        job.status = 'partial';
        job.interrupted = true;
        const results = new Map(job.rowResults.map(row => [row.sourceRowId, row]));
        const pending = job.rows.filter(row => retryableRow(results.get(row.sourceRowId)!));
        const missing = await recordExact(job, pending, results);
        for (const row of missing) Object.assign(results.get(row.sourceRowId)!, { status: 'failed', reason: 'IMPORT_INTERRUPTED' });
        job.summary = summary(job.rowResults, job.summary.from, job.summary.to);
    }
    return job;
}

async function replay(job: ImportJob, requestDigest: string) {
    if (job.requestDigest !== requestDigest) throw new ImportError(409, 'IMPORT_REQUEST_CONFLICT', 'This request ID has already been used for a different selection.');
    const current = await readStatus(job);
    return { status: current.status === 'processing' ? 202 : 200, result: formatResult(current) };
}

export async function confirmImport(user: Types.ObjectId, request: ImportRequest) {
    const { valid: rows, invalid } = splitRows(request, true);
    if (invalid.length) throw new ImportError(400, 'IMPORT_INVALID_ROWS', 'Correct the selected transactions and try again.', { rows: invalid });
    const { bankId, statementHash, parserId, parserVersion, currency, statementFrom, statementTo, requestId } = request;
    const envelope: ImportEnvelope = { bankId, statementHash, parserId, parserVersion, currency, statementFrom, statementTo };
    const canonical = [...rows].sort((first, second) => first.sourceRowId.localeCompare(second.sourceRowId)).map(row => [
        row.sourceRowId, row.amountDate, row.amountType, paise(row.amount), row.description, row.reference ?? '',
        Boolean(row.allowPossibleDuplicate), row.acknowledgedMatchHash ?? '',
    ]);
    const requestDigest = digest([envelope, canonical]);
    const key = { user, requestId };
    const existing = await statementImportModel.findOne(key).lean();
    if (existing) return replay(existing, requestDigest);

    const bank = await requireBank(user, bankId);
    const scope = { user, bankId: bank._id };
    const _id = new Types.ObjectId();
    let lease: Lease;
    try {
        lease = await acquireLease(scope, _id);
    } catch (error) {
        const racing = await statementImportModel.findOne(key).lean();
        if (racing) return replay(racing, requestDigest);
        throw error;
    }
    try {
        const racing = await statementImportModel.findOne(key).lean();
        if (racing) return replay(racing, requestDigest);
        const preview = await resolvePreview(scope, rows);
        const stale = preview.filter((result, index) => isStale(rows[index], result));
        if (stale.length) throw new ImportError(409, 'IMPORT_PREVIEW_STALE', 'Matching transactions have changed. Review the affected rows.', { rows: stale });
        const rowResults: RowResult[] = rows.map((row, index) => {
            const result = preview[index];
            return {
                sourceRowId: row.sourceRowId, importKey: row.importKey, amount: row.amount, amountType: row.amountType,
                status: result.status === 'already_imported' ? 'already_imported' : 'pending',
                transactionId: result.transactionId ? new Types.ObjectId(result.transactionId) : undefined,
            };
        });
        const dates = rows.map(row => row.amountDate).sort();
        await renewLease(lease);
        let job: ImportJob;
        try {
            const created = await statementImportModel.create({
                ...envelope, ...scope, _id, bankName: bank.name, requestId, requestDigest, status: 'processing',
                processingToken: lease.token, rows, rowResults, summary: summary(rowResults, dates[0], dates[dates.length - 1]),
            });
            job = created.toObject();
        } catch (error) {
            if (!duplicateKey(error)) throw error;
            const concurrent = await statementImportModel.findOne(key).lean();
            if (!concurrent) throw error;
            return replay(concurrent, requestDigest);
        }
        const current = await processJob(job, lease, false);
        return { status: current.status === 'completed' ? 201 : 200, result: formatResult(current) };
    } finally {
        await statementImportLockModel.deleteOne(lease);
    }
}

async function requireJob(user: Types.ObjectId, id: string) {
    const job = await statementImportModel.findOne({ _id: id, user }).lean();
    if (!job) throw new ImportError(404, 'IMPORT_NOT_FOUND', 'This import is unavailable.');
    return job;
}

export async function importStatus(user: Types.ObjectId, id: string) {
    return formatResult(await readStatus(await requireJob(user, id)));
}

export async function retryImport(user: Types.ObjectId, id: string) {
    const job = await requireJob(user, id);
    await requireBank(user, job.bankId.toString());
    if (job.status === 'completed' || job.status === 'partial' && !job.rowResults.some(retryableRow)) return formatResult(await readStatus(job));
    const lease = await acquireLease(job, job._id);
    try {
        const current = await statementImportModel.findOneAndUpdate(
            { _id: job._id, user, status: { $ne: 'completed' } },
            { $set: { processingToken: lease.token, status: 'processing' } }, { returnDocument: 'after' },
        ).lean();
        if (!current) return formatResult(await requireJob(user, id));
        return formatResult(await processJob(current, lease, true));
    } finally {
        await statementImportLockModel.deleteOne(lease);
    }
}

export async function importHistory(user: Types.ObjectId, page: number, limit: number, requestId?: string) {
    const filter = { user, ...(requestId && { requestId }) };
    const [jobs, totalCount] = await Promise.all([
        statementImportModel.find(filter).select('-rows -rowResults -requestDigest -statementHash')
            .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        statementImportModel.countDocuments(filter),
    ]);
    const processing = jobs.filter(job => job.status === 'processing');
    if (processing.length) {
        const active = await statementImportLockModel.find({ user, importId: { $in: processing.map(job => job._id) }, expiresAt: { $gt: new Date() } }).lean();
        const tokens = new Set(active.map(lock => lock.token));
        for (const job of processing) {
            if (!job.processingToken || !tokens.has(job.processingToken)) job.status = 'partial';
        }
    }
    return { page, limit, totalCount, totalPages: Math.ceil(totalCount / limit), imports: jobs.map(historyItem) };
}
