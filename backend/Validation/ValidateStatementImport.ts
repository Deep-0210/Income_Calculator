import Joi from 'joi';
import {
    CurrencyCode,
    DEFAULT_CURRENCY,
    resolveMajorAndMinorAmount,
    SUPPORTED_CURRENCIES,
} from '../Utils/currency';
import { AmountInput, amountFields, minorAmountSchema, objectId, transactionDate } from './ValidateAddAmount';

const PARSER_IDS = ['hdfc-text', 'inr-savings-statement', 'generic-text-statement'] as const;

export interface ImportEnvelope {
    bankId: string;
    statementHash: string;
    parserId: typeof PARSER_IDS[number];
    parserVersion: '1';
    currency: CurrencyCode;
    statementFrom?: string;
    statementTo?: string;
}

export interface ImportRow extends Omit<AmountInput, 'bankId'> {
    amount: number;
    amountMinor?: string;
    sourceRowId: string;
    reference?: string;
    allowPossibleDuplicate?: boolean;
    acknowledgedMatchHash?: string;
}

export interface RowIssue {
    field: string;
    code: string;
    message: string;
}

export type ImportRequest = ImportEnvelope & { requestId?: string; rows: unknown[] };
export const maxImportRows = 1000;

const sha256Hex = Joi.string().pattern(/^[0-9a-f]{64}$/);
const sourceRowId = Joi.string().max(40)
    .pattern(/^p(?:[1-9][0-9]*-r[1-9][0-9]*|(?:[1-9][0-9]?|100)-[mo](?:0|[1-9][0-9]{0,3}|10000)-(?:0|[1-9][0-9]{0,3}|10000))$/)
    .required();
const uuidV4 = Joi.string().guid({ version: ['uuidv4'] }).lowercase().required();

const envelopeSchema = {
    bankId: objectId.lowercase().required(),
    statementHash: sha256Hex.required(),
    parserId: Joi.string().valid(...PARSER_IDS).required(),
    parserVersion: Joi.string().valid('1').required(),
    currency: Joi.string().valid(...SUPPORTED_CURRENCIES).required(),
    statementFrom: transactionDate,
    statementTo: transactionDate,
    rows: Joi.array()
        .items(Joi.object({ sourceRowId }).unknown(true))
        .min(1)
        .max(maxImportRows)
        .unique('sourceRowId')
        .required(),
};

function buildRequestSchema(confirm: boolean) {
    return Joi.object<ImportRequest>({
        ...envelopeSchema,
        ...(confirm && { requestId: uuidV4 }),
    })
        .and('statementFrom', 'statementTo')
        .custom((value: ImportRequest, helpers) => {
            if (value.statementFrom && value.statementTo && value.statementFrom > value.statementTo) {
                return helpers.message({ custom: 'Statement start date must be on or before its end date.' });
            }
            return value;
        })
        .required();
}

const previewRequestSchema = buildRequestSchema(false);
const confirmRequestSchema = buildRequestSchema(true);

const { bankId: _bankId, currency: _currency, ...transactionFields } = amountFields;
const controlCharacters = /[\x00-\x08\x0e-\x1f\x7f-\x9f]/u;

// Collapse repeated whitespace before checking max lengths, while rejecting control chars.
const normalizeWhitespace = (value: unknown) => (
    typeof value === 'string' && !controlCharacters.test(value)
        ? value.replace(/\s+/gu, ' ').trim()
        : value
);

const rejectControlChars = (value: string, helpers: Joi.CustomHelpers) => (
    controlCharacters.test(value) ? helpers.error('any.invalid') : value
);

function buildRowFields(currency: CurrencyCode) {
    return {
        ...transactionFields,
        amount: Joi.number().positive().max(1_000_000_000).strict(),
        amountMinor: minorAmountSchema,
        description: amountFields.description.custom(rejectControlChars),
        sourceRowId,
        reference: Joi.string().trim().max(128).allow('').custom(rejectControlChars),
        _currency: Joi.any().strip(),
        _precision: currency,
    };
}

function makeRowSchema(confirm: boolean, currency: CurrencyCode) {
    const { _currency: _unused, _precision: _p, ...baseFields } = buildRowFields(currency);
    const base = {
        ...baseFields,
        ...(confirm && {
            allowPossibleDuplicate: Joi.boolean().strict().default(false),
            acknowledgedMatchHash: Joi.when('allowPossibleDuplicate', {
                is: true,
                then: sha256Hex.required(),
                otherwise: Joi.forbidden(),
            }),
        }),
    };

    return Joi.object<ImportRow>(base)
        .or('amount', 'amountMinor')
        .custom((value: ImportRow, helpers) => {
            const resolved = resolveMajorAndMinorAmount({
                amount: value.amount,
                amountMinor: value.amountMinor,
                currency,
            });
            if (resolved.error || resolved.amount === undefined || !resolved.amountMinor) {
                return helpers.error('amount.precision', { message: resolved.error });
            }
            return {
                ...value,
                amount: resolved.amount,
                amountMinor: resolved.amountMinor,
            };
        })
        .messages({ 'amount.precision': 'Enter a positive amount valid for this currency.' })
        .required();
}

export const validateImportRequest = (body: unknown, confirm: boolean) => (
    (confirm ? confirmRequestSchema : previewRequestSchema).validate(body)
);

export const validateImportRow = (data: unknown, confirm: boolean, currency: CurrencyCode = DEFAULT_CURRENCY) => {
    const row = data as Record<string, unknown>;
    const normalized: Record<string, unknown> = { ...row, description: normalizeWhitespace(row.description) };
    if ('reference' in row) {
        normalized.reference = normalizeWhitespace(row.reference);
    }
    return makeRowSchema(confirm, currency).validate(normalized, { abortEarly: false });
};

export const validateImportHistory = (query: unknown) => Joi.object<{
    page: number;
    limit: number;
    requestId?: string;
}>({
    page: Joi.number().integer().min(1).max(1_000_000).default(1),
    limit: Joi.number().integer().min(1).max(50).default(20),
    requestId: uuidV4.optional(),
}).validate(query);

export const validateImportRetry = (body: unknown) => Joi.object().length(0).required().validate(body);
