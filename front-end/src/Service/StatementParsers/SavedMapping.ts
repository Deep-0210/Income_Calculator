import type {
    ParsedStatement,
    SavedBankMapping,
    SavedColumnMapping,
    SavedColumnStructure,
    SavedHeaderRole,
    SavedMappingPayload,
} from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../../Utils/currency';
import { mappingError, parseGenericStatement } from './GenericStatement';
import { dateOrderEvidence, looksLikeDate } from './GenericStatementDates';
import {
    ColumnMapping,
    columnRole,
    GenericStatementDraft,
    readLayoutRows,
    TableLayout,
} from './GenericStatementLayout';

const MAX_COLUMN_SHIFT = 450;
const MAX_AVERAGE_SHIFT = 350;
const MINOR_SHIFT_THRESHOLD = 60;
const AMBIGUITY_SCORE_GAP = 250;

const DATE_ORDER_LABELS = {
    'day-first': 'Day-first dates',
    'month-first': 'Month-first dates',
    'as-written': 'Year-first or written dates',
} as const;

const MODE_LABELS = {
    separate: 'Separate debit and credit columns',
    typed: 'Amount with debit/credit indicator',
    signed: 'Signed amount',
} as const;

function clampCoordinate(value: number): number {
    return Math.max(0, Math.min(10_000, Math.round(value)));
}

export function normalizeLayoutColumns(layout: TableLayout): SavedColumnStructure[] {
    const width = Math.max(1, layout.width);
    let previousX = 0;
    return layout.columns.map(column => {
        const rawX = clampCoordinate((column.x / width) * 10_000);
        const x = Math.max(previousX, rawX);
        const right = Math.max(x, clampCoordinate((column.right / width) * 10_000));
        previousX = x;
        const detectedRole: SavedHeaderRole = layout.hasHeader ? (columnRole(column.label) ?? 'unknown') : 'unknown';
        return { role: detectedRole, x, right };
    });
}

function sanitizeColumnMapping(mapping: ColumnMapping): SavedColumnMapping {
    const error = mappingError(mapping);
    if (error || mapping.date === undefined || !mapping.dateOrder) {
        throw new Error(error || 'Complete the column mapping before saving.');
    }

    const sanitized: SavedColumnMapping = {
        mode: mapping.mode,
        dateOrder: mapping.dateOrder,
        date: mapping.date,
    };
    if (mapping.description !== undefined) sanitized.description = mapping.description;
    if (mapping.reference !== undefined) sanitized.reference = mapping.reference;
    if (mapping.balance !== undefined) sanitized.balance = mapping.balance;

    if (mapping.mode === 'separate') {
        if (mapping.debit !== undefined) sanitized.debit = mapping.debit;
        if (mapping.credit !== undefined) sanitized.credit = mapping.credit;
    } else if (mapping.mode === 'typed') {
        sanitized.amount = mapping.amount;
        sanitized.direction = mapping.direction;
    } else {
        sanitized.amount = mapping.amount;
    }
    return sanitized;
}

export function buildSavedMappingPayload(layout: TableLayout, mapping: ColumnMapping): SavedMappingPayload {
    return {
        schemaVersion: '1',
        parserId: 'generic-text-statement',
        parserVersion: '1',
        hasHeader: layout.hasHeader,
        columns: normalizeLayoutColumns(layout),
        mapping: sanitizeColumnMapping(mapping),
    };
}

export function describeSavedMapping(item: Pick<SavedMappingPayload, 'hasHeader' | 'columns' | 'mapping'>): string {
    const optional: string[] = [];
    if (item.mapping.description !== undefined) optional.push('Description');
    if (item.mapping.reference !== undefined) optional.push('Reference');
    if (item.mapping.balance !== undefined) optional.push('Running balance');

    return [
        `${item.columns.length} columns`,
        item.hasHeader ? 'Header row' : 'Numbered columns',
        DATE_ORDER_LABELS[item.mapping.dateOrder],
        MODE_LABELS[item.mapping.mode],
        ...optional,
    ].join(' · ');
}

interface CandidateMatch {
    saved: SavedBankMapping;
    layoutIndex: number;
    statement: Omit<ParsedStatement, 'statementHash'>;
    shifted: boolean;
    distance: number;
    score: number;
}

function measureStructureDistance(
    detected: SavedColumnStructure[],
    saved: SavedColumnStructure[],
): { distance: number; maxShift: number } | undefined {
    if (detected.length !== saved.length) return undefined;
    let total = 0;
    let maxShift = 0;
    for (let index = 0; index < detected.length; index++) {
        const current = detected[index];
        const expected = saved[index];
        if (current.role !== expected.role) return undefined;

        const currentMid = (current.x + current.right) / 2;
        const expectedMid = (expected.x + expected.right) / 2;
        const shift = Math.min(
            Math.abs(current.x - expected.x),
            Math.abs(current.right - expected.right),
            Math.abs(currentMid - expectedMid),
        );
        if (shift > MAX_COLUMN_SHIFT) return undefined;
        total += shift;
        if (shift > maxShift) maxShift = shift;
    }

    const averageShift = total / detected.length;
    if (averageShift > MAX_AVERAGE_SHIFT) return undefined;
    return { distance: Math.round(total), maxShift };
}

function dateOrderCompatible(draft: GenericStatementDraft, layoutIndex: number, mapping: ColumnMapping): boolean {
    if (mapping.date === undefined || !mapping.dateOrder) return false;
    const rows = readLayoutRows(draft, layoutIndex);
    const evidence = new Set(rows.map(row => dateOrderEvidence(row.cells[mapping.date!] ?? '')).filter(Boolean));
    if (mapping.dateOrder === 'day-first' && evidence.has('month-first')) return false;
    if (mapping.dateOrder === 'month-first' && evidence.has('day-first')) return false;
    if (mapping.dateOrder === 'as-written' && (evidence.has('day-first') || evidence.has('month-first') || evidence.has('ambiguous'))) {
        return false;
    }
    return true;
}

function evaluateCandidate(
    draft: GenericStatementDraft,
    layoutIndex: number,
    saved: SavedBankMapping,
    targetCurrency: CurrencyCode,
): CandidateMatch | undefined {
    if (saved.schemaVersion !== '1' || saved.parserId !== 'generic-text-statement' || saved.parserVersion !== '1') {
        return undefined;
    }
    const layout = draft.layouts[layoutIndex];
    if (!layout || layout.hasHeader !== saved.hasHeader) return undefined;
    const detectedCurrency = draft.headerCurrency ?? draft.metadata.detectedCurrency;
    if (detectedCurrency && detectedCurrency !== targetCurrency) {
        return undefined;
    }

    const detectedColumns = normalizeLayoutColumns(layout);
    const alignment = measureStructureDistance(detectedColumns, saved.columns);
    if (!alignment) return undefined;

    if (mappingError(saved.mapping)) return undefined;
    if (!dateOrderCompatible(draft, layoutIndex, saved.mapping)) return undefined;

    let statement: Omit<ParsedStatement, 'statementHash'>;
    try {
        statement = parseGenericStatement(draft, layoutIndex, saved.mapping, targetCurrency);
    } catch {
        return undefined;
    }

    const validRows = statement.rows.filter(row => row.amount > 0 && row.amountDate);
    if (!validRows.length || validRows.length !== statement.rows.length) return undefined;

    // Reject if any dated row failed value/date/balance extraction or has a running-balance discrepancy.
    const hasBlockingOrFieldError = statement.issues.some(issue => (
        (!issue.reconciliation && !issue.pageReview && !issue.blocksRow)
        || (issue.reconciliation && /differs from|does not match/i.test(issue.message))
    ));
    if (hasBlockingOrFieldError) return undefined;

    // When a balance column is part of the saved mapping and >= 2 dated rows exist,
    // require running balances to be present and reconciled.
    const layoutRows = readLayoutRows(draft, layoutIndex).filter(row => looksLikeDate(row.cells[saved.mapping.date] ?? ''));
    if (saved.mapping.balance !== undefined && layoutRows.length >= 2 && !statement.reconciled) {
        return undefined;
    }

    const score = (saved.hasHeader ? 1000 : 500)
        + (statement.reconciled ? 400 : 0)
        + validRows.length * 10
        - alignment.distance;

    return {
        saved,
        layoutIndex,
        statement,
        shifted: alignment.maxShift > MINOR_SHIFT_THRESHOLD,
        distance: alignment.distance,
        score,
    };
}

export type SavedMappingMatchResult =
    | { status: 'matched'; saved: SavedBankMapping; layoutIndex: number; statement: Omit<ParsedStatement, 'statementHash'>; shifted: boolean }
    | { status: 'ambiguous'; reason: string }
    | { status: 'none' };

export function matchSavedMappings(
    draft: GenericStatementDraft,
    savedMappings: SavedBankMapping[],
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
): SavedMappingMatchResult {
    if (!savedMappings.length) return { status: 'none' };

    const candidates: CandidateMatch[] = [];
    for (const saved of savedMappings) {
        for (let layoutIndex = 0; layoutIndex < draft.layouts.length; layoutIndex++) {
            const evaluated = evaluateCandidate(draft, layoutIndex, saved, targetCurrency);
            if (evaluated) candidates.push(evaluated);
        }
    }

    if (!candidates.length) return { status: 'none' };
    candidates.sort((a, b) => b.score - a.score || a.distance - b.distance);

    const best = candidates[0];
    const competing = candidates.find((candidate, index) => (
        index > 0
        && candidate.saved._id !== best.saved._id
        && best.score - candidate.score < AMBIGUITY_SCORE_GAP
    ));
    if (competing) {
        return {
            status: 'ambiguous',
            reason: 'Multiple saved mappings matched this statement layout. Confirm the column mapping below.',
        };
    }

    return {
        status: 'matched',
        saved: best.saved,
        layoutIndex: best.layoutIndex,
        statement: best.statement,
        shifted: best.shifted,
    };
}
