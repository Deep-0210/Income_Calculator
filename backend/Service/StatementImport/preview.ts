import { Types } from 'mongoose';
import { userAmountModel } from '../../Models/Amount';
import { StoredRow } from '../../Models/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, normalizeCurrency, toMinorUnitString } from '../../Utils/currency';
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
    toMinor,
} from './types';

const rowBucketKey = (
    date: string,
    amountType: ImportRow['amountType'],
    amount: number,
    currency: CurrencyCode,
    amountMinor?: string,
) => JSON.stringify([date, amountType, amountMinor ?? toMinorUnitString(amount, currency), currency]);

type SourceMatch = DuplicateMatch & { statementHash?: string; sourceRowId?: string };

const manualLocation = (id: string) => id.includes('-m');
const physicalLocation = (id: string) => /-[mo]/.test(id);

function nearSourcePosition(source: string, candidate?: string) {
    const position = /^p(\d+)-[mo](\d+)-(\d+)$/;
    const first = position.exec(source);
    const second = candidate && position.exec(candidate);
    return Boolean(first && second && first[1] === second[1]
        && Math.abs(Number(first[2]) - Number(second[2])) <= 65
        && Math.abs(Number(first[3]) - Number(second[3])) <= 65);
}

function asSourceMatch(record: {
    _id: Types.ObjectId;
    date: string;
    amountType: 'Debit' | 'Credit';
    amount: number;
    currency?: CurrencyCode | null;
    amountMinor?: string | null;
    description?: string | null;
    importReference?: string | null;
    importStatementHash?: string | null;
    importSourceRowId?: string | null;
}): SourceMatch {
    const currency = normalizeCurrency(record.currency);
    return {
        transactionId: record._id.toString(),
        amountDate: record.date,
        amountType: record.amountType,
        amount: record.amount,
        currency,
        amountMinor: record.amountMinor ?? toMinorUnitString(record.amount, currency),
        description: record.description ?? '',
        reference: record.importReference ?? undefined,
        statementHash: record.importStatementHash ?? undefined,
        sourceRowId: record.importSourceRowId ?? undefined,
    };
}

export async function requireOwnedBank(user: Types.ObjectId, bankId: string, expectedCurrency?: CurrencyCode) {
    const bank = await ownedBank(bankId, user);
    if (!bank) {
        throw new ImportError(404, 'IMPORT_BANK_NOT_FOUND', 'This saved bank is unavailable.');
    }
    const bankCurrency = normalizeCurrency(bank.currency);
    if (expectedCurrency && bankCurrency !== expectedCurrency) {
        throw new ImportError(
            409,
            'IMPORT_CURRENCY_MISMATCH',
            `This statement uses ${expectedCurrency}, but the selected bank account uses ${bankCurrency}.`,
        );
    }
    return { ...bank, currency: bankCurrency };
}

/** Validates each submitted row and separates valid rows from invalid ones with field issues. */
export function splitAndValidateRows(request: ImportRequest, confirm: boolean) {
    const valid: StoredRow[] = [];
    const invalid: PreviewRow[] = [];

    for (const rawRow of request.rows) {
        const { error, value } = validateImportRow(rawRow, confirm, request.currency);
        if (!error) {
            valid.push({
                ...value,
                amountMinor: value.amountMinor ?? String(toMinor(value.amount, request.currency)),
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
                const field = String(issue.path[0] ?? 'amount');
                return {
                    field,
                    code: field === 'amount' || issue.type === 'amount.precision' ? 'INVALID_AMOUNT' : 'INVALID_ROW_FIELD',
                    message: field === 'amount' || issue.type === 'amount.precision'
                        ? `Enter a positive ${request.currency} amount with supported decimal precision.`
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
): Promise<Map<string, SourceMatch[]>> {
    // Deduplicate (date, type, amount) pairs before querying MongoDB, scoped to currency.
    const uniqueCriteria = new Map<string, { date: string; amount: number; amountType: ImportRow['amountType'] }>();
    for (const row of rows) {
        const key = rowBucketKey(row.amountDate, row.amountType, row.amount, scope.currency, row.amountMinor);
        if (!uniqueCriteria.has(key)) {
            uniqueCriteria.set(key, {
                date: row.amountDate,
                amount: row.amount,
                amountType: row.amountType,
            });
        }
    }

    const currencyMatch = scope.currency === DEFAULT_CURRENCY
        ? { $or: [{ currency: DEFAULT_CURRENCY }, { currency: { $exists: false } }, { currency: null }] }
        : { currency: scope.currency };

    const criteriaList = [...uniqueCriteria.values()];
    const matchesByKey = new Map<string, SourceMatch[]>();

    for (let i = 0; i < criteriaList.length; i += IMPORT_CHUNK_SIZE) {
        const batch = criteriaList.slice(i, i + IMPORT_CHUNK_SIZE);
        const existing = await userAmountModel
            .find({
                user: scope.user,
                $and: [
                    { $or: [{ bankId: scope.bankId }, { importBankId: scope.bankId }] },
                    currencyMatch,
                    { $or: batch },
                ],
                ...(excludeImportId && { importId: { $ne: excludeImportId } }),
            })
            .select('date amount currency amountMinor amountType description importReference importStatementHash importSourceRowId')
            .sort({ _id: 1 })
            .lean();

        for (const record of existing) {
            const match = asSourceMatch(record);
            const key = rowBucketKey(match.amountDate, match.amountType, match.amount, match.currency, match.amountMinor);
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
    statementHash: string,
    excludeImportId?: Types.ObjectId,
): Promise<PreviewRow[]> {
    if (!rows.length) return [];

    const exactImports = await findExactImportedRows(scope, rows);
    const nonExactRows = rows.filter(row => !exactImports.has(row.importKey));
    const located = nonExactRows.filter(row => physicalLocation(row.sourceRowId));
    const repeatedPositions = new Set(located.filter(row => manualLocation(row.sourceRowId)
        && located.some(candidate => candidate !== row && nearSourcePosition(row.sourceRowId, candidate.sourceRowId)))
        .map(row => row.sourceRowId));
    const [candidateMatches, sourceMatches] = await Promise.all([
        fetchCandidateMatches(scope, nonExactRows, excludeImportId),
        located.length ? userAmountModel.find({
            user: scope.user, importBankId: scope.bankId, importStatementHash: statementHash,
            ...(excludeImportId && { importId: { $ne: excludeImportId } }),
        }).select('date amount currency amountMinor amountType description importReference importStatementHash importSourceRowId')
            .sort({ _id: 1 }).lean().then(records => records.map(asSourceMatch)) : [],
    ]);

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
        if (repeatedPositions.has(row.sourceRowId)) {
            return {
                ...base,
                status: 'invalid',
                issues: [{ field: 'sourceRowId', code: 'REPEATED_SOURCE_LOCATION', message: 'Another row in this selection uses the same source line.' }],
            };
        }

        const rowDescription = normalizeText(row.description);
        const rowReference = normalizeText(row.reference);
        const key = rowBucketKey(row.amountDate, row.amountType, row.amount, scope.currency, row.amountMinor);
        const matchingText = (match: SourceMatch) => rowDescription === normalizeText(match.description)
            || Boolean(rowReference && rowReference === normalizeText(match.reference));
        const locatedRow = physicalLocation(row.sourceRowId);
        const matchesById = new Map<string, SourceMatch>();
        for (const match of candidateMatches.get(key) ?? []) {
            // A different physical row in the same scan can repeat identical payment details.
            const original = match.sourceRowId;
            if (original && match.statementHash === statementHash && (locatedRow || physicalLocation(original))) {
                if (original.split('-')[0] !== row.sourceRowId.split('-')[0]) continue;
                if (locatedRow && physicalLocation(original)) continue; // Checked by physical proximity below.
            }
            if (matchingText(match)) matchesById.set(match.transactionId, match);
        }
        let sourceConflict = false;
        if (locatedRow) for (const match of sourceMatches) {
            if (match.currency !== scope.currency) continue;
            if (!nearSourcePosition(row.sourceRowId, match.sourceRowId)) continue;
            const manual = manualLocation(row.sourceRowId) || manualLocation(match.sourceRowId ?? '');
            if (manual || row.amountDate === match.amountDate || row.amount === match.amount || matchingText(match)) {
                matchesById.set(match.transactionId, match);
                sourceConflict ||= manual;
            }
        }
        const matches = [...matchesById.values()].sort((a, b) => a.transactionId.localeCompare(b.transactionId));

        if (!matches.length) {
            return { ...base, status: 'ready', selectedByDefault: true };
        }

        return {
            ...base,
            status: 'possible_duplicate',
            matchCount: matches.length,
            ...(sourceConflict ? { sourceConflict } : { matchHash: sha256Json([
                scope.user.toString(),
                scope.bankId.toString(),
                key,
                rowDescription,
                rowReference,
                matches.map(match => match.transactionId),
            ]) }),
            matches: matches.slice(0, 5).map(({ transactionId, amountDate, amount, currency, amountMinor, amountType, reference, description }) => ({
                transactionId, amountDate, amount, currency, amountMinor, amountType, reference, description: description.slice(0, 128),
            })),
        };
    });
}

/** Returns true if duplicate matches changed since the user previewed this row. */
export function isPreviewStale(row: StoredRow, analyzed: PreviewRow): boolean {
    if (analyzed.status === 'invalid' || analyzed.sourceConflict) return true;
    if (analyzed.status === 'possible_duplicate') {
        return !row.allowPossibleDuplicate || row.acknowledgedMatchHash !== analyzed.matchHash;
    }
    return analyzed.status === 'ready' && Boolean(row.allowPossibleDuplicate);
}
