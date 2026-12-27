import mongoose, { Schema, Types } from 'mongoose';
import { ImportEnvelope, ImportRow } from '../Validation/ValidateStatementImport';

export type ImportStatus = 'processing' | 'partial' | 'completed';
export type ImportRowStatus = 'pending' | 'inserted' | 'already_imported' | 'failed' | 'needs_review';
export type StoredRow = ImportRow & { importKey: string };

export interface RowResult {
    sourceRowId: string;
    importKey: string;
    status: ImportRowStatus;
    amount: number;
    amountMinor?: string;
    amountType: ImportRow['amountType'];
    transactionId?: Types.ObjectId;
    reason?: string;
}

export interface ImportSummary {
    submitted: number;
    inserted: number;
    alreadyImported: number;
    pending: number;
    failed: number;
    needsReview: number;
    incomeAdded: number;
    expensesAdded: number;
    netAdded: number;
    from: string;
    to: string;
}

export interface ImportSummaryMinor {
    incomeAddedMinor: string;
    expensesAddedMinor: string;
    netAddedMinor: string;
}

export interface ImportJob extends Omit<ImportEnvelope, 'bankId'> {
    _id: Types.ObjectId;
    user: Types.ObjectId;
    bankId: Types.ObjectId;
    bankName: string;
    requestId: string;
    requestDigest: string;
    status: ImportStatus;
    rows: StoredRow[];
    rowResults: RowResult[];
    summary: ImportSummary;
    summaryMinor?: ImportSummaryMinor;
    processingToken?: string;
    createdAt: Date;
    updatedAt: Date;
    completedAt?: Date;
}

const rowResult = new Schema<RowResult>({
    sourceRowId: { type: String, required: true },
    importKey: { type: String, required: true },
    status: { type: String, enum: ['pending', 'inserted', 'already_imported', 'failed', 'needs_review'], required: true },
    transactionId: Schema.Types.ObjectId,
    reason: String,
    amount: { type: Number, required: true },
    amountMinor: String,
    amountType: { type: String, enum: ['Debit', 'Credit'], required: true },
}, { _id: false });

const storedRow = new Schema<StoredRow>({
    sourceRowId: { type: String, required: true },
    importKey: { type: String, required: true },
    amountDate: { type: String, required: true },
    amount: { type: Number, required: true },
    amountMinor: String,
    amountType: { type: String, enum: ['Debit', 'Credit'], required: true },
    description: String,
    reference: String,
    allowPossibleDuplicate: Boolean,
    acknowledgedMatchHash: String,
}, { _id: false });

const schema = new Schema<ImportJob>({
    user: { type: Schema.Types.ObjectId, required: true },
    bankId: { type: Schema.Types.ObjectId, required: true },
    bankName: { type: String, required: true },
    requestId: { type: String, required: true },
    requestDigest: { type: String, required: true },
    statementHash: { type: String, required: true },
    parserId: { type: String, required: true },
    parserVersion: { type: String, required: true },
    currency: { type: String, required: true },
    statementFrom: String,
    statementTo: String,
    status: { type: String, enum: ['processing', 'partial', 'completed'], required: true },
    rows: { type: [storedRow], default: [] },
    rowResults: { type: [rowResult], required: true },
    summary: {
        submitted: Number, inserted: Number, alreadyImported: Number, pending: Number, failed: Number, needsReview: Number,
        incomeAdded: Number, expensesAdded: Number, netAdded: Number,
        from: String, to: String,
    },
    summaryMinor: {
        incomeAddedMinor: String, expensesAddedMinor: String, netAddedMinor: String,
    },
    processingToken: String,
    completedAt: Date,
}, { timestamps: true });

schema.index({ user: 1, requestId: 1 }, { unique: true });
schema.index({ user: 1, createdAt: -1, _id: -1 });

export const statementImportModel = mongoose.model<ImportJob>('StatementImport', schema);
