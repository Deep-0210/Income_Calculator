import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { ImportJob, RowResult } from '../../Models/StatementImport';
import { ImportRow, RowIssue } from '../../Validation/ValidateStatementImport';

export interface DuplicateMatch {
    transactionId: string;
    amountDate: string;
    amountType: ImportRow['amountType'];
    amount: number;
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
    transactionId?: string;
}

export interface BankScope {
    user: Types.ObjectId;
    bankId: Types.ObjectId;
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

/** Converts rupees to integer paise to avoid floating-point rounding drift. */
export const toPaise = (amount: number): number => Math.round(amount * 100);

export const sha256Json = (input: unknown): string => (
    createHash('sha256').update(JSON.stringify(input)).digest('hex')
);

export const normalizeText = (value?: string | null): string => (
    (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
);

export const isRetryableRow = (row: RowResult): boolean => (
    row.status === 'failed' || row.status === 'pending'
);
