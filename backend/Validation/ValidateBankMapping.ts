import Joi from 'joi';

export const HEADER_ROLES = [
    'date',
    'valueDate',
    'description',
    'reference',
    'debit',
    'credit',
    'amount',
    'direction',
    'balance',
    'unknown',
] as const;

export const SCHEMA_VERSIONS = ['1'] as const;
export const PARSER_IDS = ['generic-text-statement'] as const;
export const PARSER_VERSIONS = ['1'] as const;
export const AMOUNT_MODES = ['separate', 'typed', 'signed'] as const;
export const DATE_ORDERS = ['day-first', 'month-first', 'as-written'] as const;

export interface SavedColumnStructure {
    role: typeof HEADER_ROLES[number];
    x: number;
    right: number;
}

export interface SavedColumnMapping {
    mode: typeof AMOUNT_MODES[number];
    dateOrder: typeof DATE_ORDERS[number];
    date: number;
    description?: number;
    reference?: number;
    debit?: number;
    credit?: number;
    amount?: number;
    direction?: number;
    balance?: number;
}

export interface BankMappingInput {
    schemaVersion: typeof SCHEMA_VERSIONS[number];
    parserId: typeof PARSER_IDS[number];
    parserVersion: typeof PARSER_VERSIONS[number];
    hasHeader: boolean;
    columns: SavedColumnStructure[];
    mapping: SavedColumnMapping;
}

const coordinate = Joi.number().integer().min(0).max(10_000).strict().required();
const optionalColumnIndex = Joi.number().integer().min(0).max(13).strict();

const columnStructureSchema = Joi.object<SavedColumnStructure>({
    role: Joi.string().valid(...HEADER_ROLES).required(),
    x: coordinate,
    right: coordinate,
})
    .custom((value: SavedColumnStructure, helpers) => {
        if (value.right < value.x) {
            return helpers.message({ custom: 'Column end position must be on or after its start position.' });
        }
        return value;
    })
    .unknown(false)
    .required();

const columnMappingSchema = Joi.object<SavedColumnMapping>({
    mode: Joi.string().valid(...AMOUNT_MODES).required(),
    dateOrder: Joi.string().valid(...DATE_ORDERS).required(),
    date: optionalColumnIndex.required(),
    description: optionalColumnIndex,
    reference: optionalColumnIndex,
    balance: optionalColumnIndex,
    debit: Joi.when('mode', {
        is: 'separate',
        then: optionalColumnIndex,
        otherwise: Joi.forbidden(),
    }),
    credit: Joi.when('mode', {
        is: 'separate',
        then: optionalColumnIndex,
        otherwise: Joi.forbidden(),
    }),
    amount: Joi.when('mode', {
        is: Joi.valid('typed', 'signed'),
        then: optionalColumnIndex.required(),
        otherwise: Joi.forbidden(),
    }),
    direction: Joi.when('mode', {
        is: 'typed',
        then: optionalColumnIndex.required(),
        otherwise: Joi.forbidden(),
    }),
})
    .custom((value: SavedColumnMapping, helpers) => {
        if (value.mode === 'separate' && value.debit === undefined && value.credit === undefined) {
            return helpers.message({ custom: 'Choose a debit or credit column.' });
        }
        const assigned = [
            value.date,
            value.description,
            value.reference,
            value.balance,
            value.debit,
            value.credit,
            value.amount,
            value.direction,
        ].filter((index): index is number => index !== undefined);
        if (new Set(assigned).size !== assigned.length) {
            return helpers.message({ custom: 'Each column can be assigned to at most one field.' });
        }
        return value;
    })
    .unknown(false)
    .required();

const bankMappingSchema = Joi.object<BankMappingInput>({
    schemaVersion: Joi.string().valid(...SCHEMA_VERSIONS).required(),
    parserId: Joi.string().valid(...PARSER_IDS).required(),
    parserVersion: Joi.string().valid(...PARSER_VERSIONS).required(),
    hasHeader: Joi.boolean().strict().required(),
    columns: Joi.array().items(columnStructureSchema).min(2).max(14).required(),
    mapping: columnMappingSchema,
})
    .custom((value: BankMappingInput, helpers) => {
        for (let index = 1; index < value.columns.length; index++) {
            if (value.columns[index].x < value.columns[index - 1].x) {
                return helpers.message({ custom: 'Columns must be ordered from left to right.' });
            }
        }
        if (!value.hasHeader && value.columns.some(column => column.role !== 'unknown')) {
            return helpers.message({ custom: 'Headerless layouts cannot assign header roles.' });
        }
        const count = value.columns.length;
        const assigned = [
            value.mapping.date,
            value.mapping.description,
            value.mapping.reference,
            value.mapping.balance,
            value.mapping.debit,
            value.mapping.credit,
            value.mapping.amount,
            value.mapping.direction,
        ].filter((index): index is number => index !== undefined);
        if (assigned.some(index => index >= count)) {
            return helpers.message({ custom: 'Assigned column index exceeds the detected columns.' });
        }
        return value;
    })
    .unknown(false)
    .required();

export const validateBankMapping = (data: unknown) => bankMappingSchema.validate(data);
