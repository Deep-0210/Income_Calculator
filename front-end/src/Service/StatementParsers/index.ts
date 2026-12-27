import { ParsedStatement, PositionedText } from '../../Components/Types/StatementImport';
import { CurrencyCode, DEFAULT_CURRENCY } from '../../Utils/currency';
import { hdfcStatement } from './HdfcStatement';
import { inrSavingsStatement } from './InrSavingsStatement';
import { autoMapStatement, currencyMismatchMessage, inferBalancedMapping, statementCurrencyMismatch } from './GenericStatement';
import { GenericStatementDraft, inspectGenericStatement } from './GenericStatementLayout';
import { hasTransactionLine } from './ScanLayout';

const parsers = [hdfcStatement, inrSavingsStatement];

export class StatementTableError extends Error {}

export function prepareStatement(
    pages: PositionedText[][],
    pageWidths?: number[],
    targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
): {
    statement?: Omit<ParsedStatement, 'statementHash'>;
    draft?: GenericStatementDraft;
    layoutIndex?: number;
} {
    if (!pages.some(page => page.some(item => item.text.trim()))) {
        throw new StatementTableError('No readable transaction text was found.');
    }
    const matches = parsers.filter(parser => parser.supports(pages));
    if (matches.length === 1) {
        const result = matches[0].parse(pages);
        if (result.detectedCurrency && result.detectedCurrency !== targetCurrency) {
            throw new Error(currencyMismatchMessage(result.detectedCurrency, targetCurrency));
        }
        if (targetCurrency === DEFAULT_CURRENCY) {
            result.currency = DEFAULT_CURRENCY;
            const dates = result.rows.filter(row => row.amount > 0).map(row => row.amountDate).filter(Boolean).sort();
            if (dates.length) {
                result.statementFrom ??= dates[0];
                result.statementTo ??= dates.at(-1);
                const readPages = new Set(result.rows.filter(row => row.amountDate && row.amount > 0)
                    .map(row => row.sourceRowId.split('-')[0]));
                const needsMapping = pages.some((items, index) => items.some(item => item.source === 'ocr')
                    && !readPages.has(`p${index + 1}`) && hasTransactionLine(items));
                if (needsMapping) {
                    const draft = inspectGenericStatement(pages, pageWidths);
                    const mismatch = statementCurrencyMismatch(draft, targetCurrency);
                    if (mismatch) {
                        throw new Error(currencyMismatchMessage(mismatch, targetCurrency));
                    }
                    if (draft.layouts.length) return { statement: result, draft };
                }
                return { statement: result };
            }
        }
    }
    const draft = inspectGenericStatement(pages, pageWidths);
    const detected = statementCurrencyMismatch(draft, targetCurrency);
    if (detected) {
        throw new Error(currencyMismatchMessage(detected, targetCurrency));
    }
    if (!draft.layouts.length) throw new StatementTableError('No transaction table could be detected. Try a clearer copy of the statement.');
    const mapped = autoMapStatement(draft, targetCurrency) ?? inferBalancedMapping(draft, targetCurrency);
    return mapped && !('layoutIndex' in mapped) ? mapped : { draft, ...mapped };
}
