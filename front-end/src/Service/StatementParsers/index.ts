import { ParsedStatement, PositionedText } from '../../Components/Types/StatementImport';
import { hdfcStatement } from './HdfcStatement';
import { inrSavingsStatement } from './InrSavingsStatement';
import { autoMapStatement } from './GenericStatement';
import { GenericStatementDraft, inspectGenericStatement } from './GenericStatementLayout';

const parsers = [hdfcStatement, inrSavingsStatement];

export function prepareStatement(pages: PositionedText[][]): {
    statement?: Omit<ParsedStatement, 'statementHash'>;
    draft?: GenericStatementDraft;
    layoutIndex?: number;
} {
    if (!pages.some(page => page.some(item => item.text.trim()))) {
        throw new Error('This appears to be a scanned statement. Choose a downloadable text-based PDF.');
    }
    const matches = parsers.filter(parser => parser.supports(pages));
    if (matches.length === 1) {
        const result = matches[0].parse(pages);
        if (result.detectedCurrency && result.detectedCurrency !== 'INR') throw new Error('Only INR bank statements can be imported.');
        if (result.rows.some(row => row.amountDate && row.amount > 0)) return { statement: result };
    }
    const draft = inspectGenericStatement(pages);
    if (draft.foreignCurrency || draft.metadata.detectedCurrency && draft.metadata.detectedCurrency !== 'INR') throw new Error('Only INR bank statements can be imported.');
    if (!draft.layouts.length) throw new Error('No transaction table could be detected. Download the text-based statement PDF from your bank and try again.');
    return { draft, ...autoMapStatement(draft) };
}
