import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { ImportJob, RowResult } from '../../Models/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY, fromMinorUnits, toMinorUnits } from '../../Utils/currency';
import { ImportRow, RowIssue } from '../../Validation/ValidateStatementImport';

export interface DuplicateMatch {
    transactionId: string;
    amountDate: string;
    amountType: ImportRow['amountType'];
    amount: number;
    currency: CurrencyCode;
    amountMinor: string;
    description: string;
    reference?: string;
}

export interface PreviewRow {
    sourceRowId: string;
    status: 'ready' | 'possible_duplicate' | 'already_imported' | 'invalid';
    selectedByDefault: boolean;
    issues: RowIssue[];
    matches: DuplicateMatch[];
    matchCount?: number;
    matchHash?: string;
    sourceConflict?: boolean;
    transactionId?: string;
}

export interface BankScope {
    user: Types.ObjectId;
    bankId: Types.ObjectId;
    currency: CurrencyCode;
}

export type JobView = ImportJob & { interrupted?: boolean };

export const IMPORT_CHUNK_SIZE = 100;

export class ImportError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly details: object = {},
    ) {
        super(message);
    }
}

/** Converts an amount to integer minor units for exact arithmetic in the given currency. */
export const toMinor = (amount: number, currency: CurrencyCode = DEFAULT_CURRENCY): number => (
    toMinorUnits(amount, currency)
);

export const fromMinor = (minor: number | string | bigint, currency: CurrencyCode = DEFAULT_CURRENCY): number => (
    fromMinorUnits(minor, currency)
);

export function importErrorName(error: unknown): string {
    return error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name) ? error.name : 'UnknownError';
}

/** Converts rupees to integer paise to avoid floating-point rounding drift. */
export const toPaise = (amount: number): number => toMinorUnits(amount, DEFAULT_CURRENCY);

export const sha256Json = (input: unknown): string => (
    createHash('sha256').update(JSON.stringify(input)).digest('hex')
);

export const normalizeText = (value?: string | null): string => (
    (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
);

export const isRetryableRow = (row: RowResult): boolean => (
    row.status === 'failed' || row.status === 'pending'
);
