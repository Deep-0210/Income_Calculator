import type { CurrencyCode } from '../../Utils/currency';

export interface StatementRow {
    sourceRowId: string;
    amountDate: string;
    description: string;
    reference?: string;
    amountType: 'Debit' | 'Credit';
    amount: number;
    amountMinor?: string;
}

export interface PagePosition {
    x: number;
    y: number;
}

export interface RowEvidence {
    position?: PagePosition;
    runningPaise?: number;
}

export interface RecoveredRow {
    row: StatementRow;
    position: PagePosition;
    runningPaise?: number;
}

export interface PositionedText {
    text: string;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    source?: 'native' | 'ocr';
    confidence?: number;
    locator?: string;
    position?: PagePosition;
    conflicts?: boolean;
}

export interface StatementIssue {
    page: number;
    sourceRowId?: string;
    message: string;
    sourceExcerpt?: string;
    blocksRow?: boolean;
    reconciliation?: boolean;
    reconciliationUnavailable?: boolean;
    pageReview?: boolean;
}

export type StatementReadProgress = {
    page: number;
    total: number;
    phase: 'text' | 'ocr';
    fraction?: number;
};

export interface StatementPage {
    page: number;
    rotation: number;
    status: 'read' | 'needs-review' | 'no-transactions' | 'excluded';
    source: 'native' | 'ocr' | 'mixed';
}

type StatementParserId = 'hdfc-text' | 'inr-savings-statement' | 'generic-text-statement';

export interface ParsedStatement {
    parserId: StatementParserId;
    parserVersion: '1';
    statementHash: string;
    currency?: CurrencyCode;
    detectedCurrency: string | null;
    maskedAccountHint?: string;
    statementFrom?: string;
    statementTo?: string;
    openingBalancePaise?: number;
    closingBalancePaise?: number;
    declaredDebitPaise?: number;
    declaredCreditPaise?: number;
    reconciled: boolean;
    rows: StatementRow[];
    issues: StatementIssue[];
    evidence?: Record<string, RowEvidence>;
}

export interface StatementParser {
    supports(pages: PositionedText[][]): boolean;
    parse(pages: PositionedText[][]): Omit<ParsedStatement, 'statementHash'>;
}

export interface ImportEnvelope {
    bankId: string;
    statementHash: string;
    parserId: StatementParserId;
    parserVersion: '1';
    currency: CurrencyCode;
    statementFrom?: string;
    statementTo?: string;
}

export interface PreviewRow {
    sourceRowId: string;
    status: 'ready' | 'possible_duplicate' | 'already_imported' | 'invalid';
    selectedByDefault: boolean;
    issues: { field: string; code: string; message: string }[];
    matches: (Omit<StatementRow, 'sourceRowId'> & { transactionId: string; currency?: CurrencyCode; amountMinor?: string })[];
    matchCount?: number;
    matchHash?: string;
    sourceConflict?: boolean;
    transactionId?: string;
}

export type ConfirmedRow = StatementRow & { allowPossibleDuplicate?: boolean; acknowledgedMatchHash?: string };
export type ImportConfirmation = ImportEnvelope & { requestId: string; rows: ConfirmedRow[] };
export type ImportStatus = 'completed' | 'processing' | 'partial';

export interface ImportHistoryItem {
    importId: string;
    requestId: string;
    bankId: string;
    bankName: string;
    currency?: CurrencyCode;
    statementFrom?: string;
    statementTo?: string;
    status: ImportStatus;
    submitted: number;
    inserted: number;
    alreadyImported: number;
    pending: number;
    failed: number;
    needsReview: number;
    createdAt: string;
    completedAt?: string;
}

export interface ImportResult extends Omit<ImportHistoryItem, 'currency'>, ImportEnvelope {
    Message: string;
    retryable: boolean;
    summary: {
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
    };
    summaryMinor?: {
        incomeAddedMinor: string;
        expensesAddedMinor: string;
        netAddedMinor: string;
    };
    rows: {
        sourceRowId: string;
        status: 'pending' | 'inserted' | 'already_imported' | 'failed' | 'needs_review';
        transactionId?: string;
        reason?: string;
        input?: StatementRow;
    }[];
}

export interface ImportHistory {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
    imports: ImportHistoryItem[];
}

export type SavedHeaderRole =
    | 'date'
    | 'valueDate'
    | 'description'
    | 'reference'
    | 'debit'
    | 'credit'
    | 'amount'
    | 'direction'
    | 'balance'
    | 'unknown';

export type SavedAmountMode = 'separate' | 'typed' | 'signed';
export type SavedDateOrder = 'day-first' | 'month-first' | 'as-written';

export interface SavedColumnStructure {
    role: SavedHeaderRole;
    x: number;
    right: number;
}

export interface SavedColumnMapping {
    mode: SavedAmountMode;
    dateOrder: SavedDateOrder;
    date: number;
    description?: number;
    reference?: number;
    debit?: number;
    credit?: number;
    amount?: number;
    direction?: number;
    balance?: number;
}

export interface SavedMappingPayload {
    schemaVersion: '1';
    parserId: 'generic-text-statement';
    parserVersion: '1';
    hasHeader: boolean;
    columns: SavedColumnStructure[];
    mapping: SavedColumnMapping;
}

export interface SavedBankMapping extends SavedMappingPayload {
    _id: string;
    bankId: string;
    signature: string;
    createdAt: string;
    updatedAt: string;
}

export const OCR_LANGUAGES = [
    { code: 'eng', label: 'English (built-in offline)' },
    { code: 'deu', label: 'Deutsch — German' },
    { code: 'fra', label: 'Français — French' },
    { code: 'spa', label: 'Español — Spanish' },
    { code: 'ita', label: 'Italiano — Italian' },
    { code: 'por', label: 'Português — Portuguese' },
    { code: 'nld', label: 'Nederlands — Dutch' },
    { code: 'hin', label: 'हिन्दी — Hindi' },
] as const;

export type OcrLanguage = (typeof OCR_LANGUAGES)[number]['code'];
export const DEFAULT_OCR_LANGUAGE: OcrLanguage = 'eng';
