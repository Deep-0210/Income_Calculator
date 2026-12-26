export interface StatementRow {
    sourceRowId: string;
    amountDate: string;
    description: string;
    reference?: string;
    amountType: 'Debit' | 'Credit';
    amount: number;
}

export interface PositionedText {
    text: string;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface StatementIssue {
    page: number;
    sourceRowId?: string;
    message: string;
    sourceExcerpt?: string;
}

type StatementParserId = 'hdfc-text' | 'inr-savings-statement' | 'generic-text-statement';

export interface ParsedStatement {
    parserId: StatementParserId;
    parserVersion: '1';
    statementHash: string;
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
    currency: 'INR';
    statementFrom?: string;
    statementTo?: string;
}

export interface PreviewRow {
    sourceRowId: string;
    status: 'ready' | 'possible_duplicate' | 'already_imported' | 'invalid';
    selectedByDefault: boolean;
    issues: { field: string; code: string; message: string }[];
    matches: (Omit<StatementRow, 'sourceRowId'> & { transactionId: string })[];
    matchCount?: number;
    matchHash?: string;
}

export type ConfirmedRow = StatementRow & { allowPossibleDuplicate?: boolean; acknowledgedMatchHash?: string };
export type ImportConfirmation = ImportEnvelope & { requestId: string; rows: ConfirmedRow[] };
export type ImportStatus = 'completed' | 'processing' | 'partial';

export interface ImportHistoryItem {
    importId: string;
    requestId: string;
    bankId: string;
    bankName: string;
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

export interface ImportResult extends ImportHistoryItem, ImportEnvelope {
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
