import { Types } from 'mongoose';
import { userAmountModel } from '../../Models/Amount';
import { StoredRow } from '../../Models/StatementImport';
import { ImportRequest, ImportRow, validateImportRow } from '../../Validation/ValidateStatementImport';
import { ownedBank } from '../TransactionFields';
import {
    BankScope,
    DuplicateMatch,
    IMPORT_CHUNK_SIZE,
    ImportError,
    normalizeText,
    PreviewRow,
    sha256Json,
    toPaise,
} from './types';

const rowBucketKey = (date: string, amountType: ImportRow['amountType'], amount: number) => (
    JSON.stringify([date, amountType, toPaise(amount)])
);

export async function requireOwnedBank(user: Types.ObjectId, bankId: string) {
    const bank = await ownedBank(bankId, user);
    if (!bank) {
        throw new ImportError(404, 'IMPORT_BANK_NOT_FOUND', 'This saved bank is unavailable.');
    }
    return bank;
}

/** Validates each submitted row and separates valid rows from invalid ones with field issues. */
export function splitAndValidateRows(request: ImportRequest, confirm: boolean) {
    const valid: StoredRow[] = [];
    const invalid: PreviewRow[] = [];

    for (const rawRow of request.rows) {
        const { error, value } = validateImportRow(rawRow, confirm);
        if (!error) {
            valid.push({
                ...value,
                importKey: sha256Json([request.statementHash, value.sourceRowId]),
            });
            continue;
        }

        const { sourceRowId } = rawRow as { sourceRowId: string };
        invalid.push({
            sourceRowId,
            status: 'invalid',
            selectedByDefault: false,
            matches: [],
            issues: error.details.map(issue => {
                const field = String(issue.path[0]);
                return {
                    field,
                    code: field === 'amount' ? 'INVALID_AMOUNT' : 'INVALID_ROW_FIELD',
                    message: field === 'amount'
                        ? 'Enter a positive amount with up to two decimal places.'
                        : issue.message,
                };
            }),
        });
    }

    return { valid, invalid };
}

/** Looks up transactions already saved with the exact same statementHash + sourceRowId key. */
export async function findExactImportedRows(scope: BankScope, rows: StoredRow[]) {
    const existing = await userAmountModel
        .find({
            user: scope.user,
            importBankId: scope.bankId,
            importKey: { $in: rows.map(row => row.importKey) },
        })
        .select('importKey importId')
        .lean();

    return new Map(existing.map(record => [record.importKey, record]));
}

async function fetchCandidateMatches(
    scope: BankScope,
    rows: StoredRow[],
    excludeImportId?: Types.ObjectId,
): Promise<Map<string, DuplicateMatch[]>> {
    // Deduplicate (date, type, amount) pairs before querying MongoDB.
    const uniqueCriteria = new Map<string, { date: string; amount: number; amountType: ImportRow['amountType'] }>();
    for (const row of rows) {
        const key = rowBucketKey(row.amountDate, row.amountType, row.amount);
        if (!uniqueCriteria.has(key)) {
            uniqueCriteria.set(key, {
                date: row.amountDate,
                amount: row.amount,
                amountType: row.amountType,
            });
        }
    }

    const criteriaList = [...uniqueCriteria.values()];
    const matchesByKey = new Map<string, DuplicateMatch[]>();

    for (let i = 0; i < criteriaList.length; i += IMPORT_CHUNK_SIZE) {
        const batch = criteriaList.slice(i, i + IMPORT_CHUNK_SIZE);
        const existing = await userAmountModel
            .find({
                user: scope.user,
                $and: [
                    { $or: [{ bankId: scope.bankId }, { importBankId: scope.bankId }] },
                    { $or: batch },
                ],
                ...(excludeImportId && { importId: { $ne: excludeImportId } }),
            })
            .select('date amount amountType description importReference')
            .sort({ _id: 1 })
            .lean();

        for (const record of existing) {
            const match: DuplicateMatch = {
                transactionId: record._id.toString(),
                amountDate: record.date,
                amountType: record.amountType,
                amount: record.amount,
                description: record.description ?? '',
                reference: record.importReference ?? undefined,
            };
            const key = rowBucketKey(match.amountDate, match.amountType, match.amount);
            const bucket = matchesByKey.get(key);
            if (bucket) bucket.push(match);
            else matchesByKey.set(key, [match]);
        }
    }

    return matchesByKey;
}

/** Classifies valid rows as `already_imported`, `possible_duplicate`, or `ready`. */
export async function analyzeRows(
    scope: BankScope,
    rows: StoredRow[],
    excludeImportId?: Types.ObjectId,
): Promise<PreviewRow[]> {
    if (!rows.length) return [];

    const exactImports = await findExactImportedRows(scope, rows);
    const nonExactRows = rows.filter(row => !exactImports.has(row.importKey));
    const candidateMatches = await fetchCandidateMatches(scope, nonExactRows, excludeImportId);

    return rows.map(row => {
        const base = {
            sourceRowId: row.sourceRowId,
            selectedByDefault: false,
            issues: [],
            matches: [],
        };

        const exactRecord = exactImports.get(row.importKey);
        if (exactRecord) {
            return {
                ...base,
                status: 'already_imported',
                transactionId: exactRecord._id.toString(),
            };
        }

        const rowDescription = normalizeText(row.description);
        const rowReference = normalizeText(row.reference);
        const key = rowBucketKey(row.amountDate, row.amountType, row.amount);
        const matches = (candidateMatches.get(key) ?? []).filter(match => (
            rowDescription === normalizeText(match.description)
            || Boolean(rowReference && rowReference === normalizeText(match.reference))
        ));

        if (!matches.length) {
            return { ...base, status: 'ready', selectedByDefault: true };
        }

        return {
            ...base,
            status: 'possible_duplicate',
            matchCount: matches.length,
            matchHash: sha256Json([
                scope.user.toString(),
                scope.bankId.toString(),
                key,
                rowDescription,
                rowReference,
                matches.map(match => match.transactionId),
            ]),
            matches: matches.slice(0, 5).map(match => ({
                ...match,
                description: match.description.slice(0, 128),
            })),
        };
    });
}

/** Returns true if duplicate matches changed since the user previewed this row. */
export function isPreviewStale(row: StoredRow, analyzed: PreviewRow): boolean {
    if (analyzed.status === 'possible_duplicate') {
        return !row.allowPossibleDuplicate || row.acknowledgedMatchHash !== analyzed.matchHash;
    }
    return analyzed.status === 'ready' && Boolean(row.allowPossibleDuplicate);
}
