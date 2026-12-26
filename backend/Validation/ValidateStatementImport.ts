import Joi from 'joi';
import { AmountInput, amountFields, objectId, transactionDate } from './ValidateAddAmount';

const parserIds = ['hdfc-text', 'inr-savings-statement', 'generic-text-statement'] as const;

export interface ImportEnvelope {
    bankId: string;
    statementHash: string;
    parserId: typeof parserIds[number];
    parserVersion: '1';
    currency: 'INR';
    statementFrom?: string;
    statementTo?: string;
}

export interface ImportRow extends Omit<AmountInput, 'bankId'> {
    sourceRowId: string;
    reference?: string;
    allowPossibleDuplicate?: boolean;
    acknowledgedMatchHash?: string;
}

export interface RowIssue { field: string; code: string; message: string }
export type ImportRequest = ImportEnvelope & { requestId?: string; rows: unknown[] };
export const maxImportRows = 1000;
const hash = Joi.string().pattern(/^[0-9a-f]{64}$/);
const sourceRowId = Joi.string().max(40).pattern(/^p[1-9][0-9]*-r[1-9][0-9]*$/).required();
const uuid = Joi.string().guid({ version: ['uuidv4'] }).lowercase().required();
const envelope = {
    bankId: objectId.lowercase().required(),
    statementHash: hash.required(),
    parserId: Joi.string().valid(...parserIds).required(),
    parserVersion: Joi.string().valid('1').required(),
    currency: Joi.string().valid('INR').required(),
    statementFrom: transactionDate,
    statementTo: transactionDate,
    rows: Joi.array().items(Joi.object({ sourceRowId }).unknown(true)).min(1).max(maxImportRows).unique('sourceRowId').required(),
};

const requestSchema = (confirm: boolean) => Joi.object<ImportRequest>({ ...envelope, ...(confirm && { requestId: uuid }) })
    .and('statementFrom', 'statementTo').custom((value: ImportRequest, helpers) => {
        if (value.statementFrom && value.statementTo && value.statementFrom > value.statementTo) return helpers.message({ custom: 'Statement start date must be on or before its end date.' });
        return value;
    }).required();
const previewSchema = requestSchema(false);
const confirmationSchema = requestSchema(true);

const { bankId: _bankId, ...transactionFields } = amountFields;
// Allow ordinary whitespace to be normalized before applying the existing length limits.
const controlCharacters = /[\x00-\x08\x0e-\x1f\x7f-\x9f]/u;
const normalizeText = (value: unknown) => typeof value === 'string' && !controlCharacters.test(value) ? value.replace(/\s+/gu, ' ').trim() : value;
const safeText = (value: string, helpers: Joi.CustomHelpers) => controlCharacters.test(value) ? helpers.error('any.invalid') : value;
const rowFields = {
    ...transactionFields,
    amount: transactionFields.amount.strict(),
    description: amountFields.description.custom(safeText),
    sourceRowId,
    reference: Joi.string().trim().max(128).allow('').custom(safeText),
};
const previewRow = Joi.object<ImportRow>(rowFields).required();
const confirmationRow = Joi.object<ImportRow>({
    ...rowFields,
    allowPossibleDuplicate: Joi.boolean().strict().default(false),
    acknowledgedMatchHash: Joi.when('allowPossibleDuplicate', { is: true, then: hash.required(), otherwise: Joi.forbidden() }),
}).required();

export const validateImportRequest = (body: unknown, confirm: boolean) => (confirm ? confirmationSchema : previewSchema).validate(body);
export const validateImportRow = (data: unknown, confirm: boolean) => {
    const row = data as Record<string, unknown>;
    const normalized = { ...row, description: normalizeText(row.description) };
    if ('reference' in row) Object.assign(normalized, { reference: normalizeText(row.reference) });
    return (confirm ? confirmationRow : previewRow).validate(normalized, { abortEarly: false });
};
export const validateImportHistory = (query: unknown) => Joi.object<{ page: number; limit: number; requestId?: string }>({
    page: Joi.number().integer().min(1).max(1_000_000).default(1),
    limit: Joi.number().integer().min(1).max(50).default(20),
    requestId: uuid.optional(),
}).validate(query);
export const validateImportRetry = (body: unknown) => Joi.object().length(0).required().validate(body);
