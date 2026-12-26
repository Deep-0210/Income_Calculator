import mongoose, { Schema } from 'mongoose';
import {
    AMOUNT_MODES,
    DATE_ORDERS,
    HEADER_ROLES,
    PARSER_IDS,
    PARSER_VERSIONS,
    SCHEMA_VERSIONS,
} from '../Validation/ValidateBankMapping';

const columnStructureSchema = new Schema({
    role: { type: String, enum: HEADER_ROLES, required: true },
    x: { type: Number, required: true, min: 0, max: 10_000 },
    right: { type: Number, required: true, min: 0, max: 10_000 },
}, { _id: false });

const columnMappingSchema = new Schema({
    mode: { type: String, enum: AMOUNT_MODES, required: true },
    dateOrder: { type: String, enum: DATE_ORDERS, required: true },
    date: { type: Number, required: true, min: 0, max: 13 },
    description: { type: Number, min: 0, max: 13 },
    reference: { type: Number, min: 0, max: 13 },
    debit: { type: Number, min: 0, max: 13 },
    credit: { type: Number, min: 0, max: 13 },
    amount: { type: Number, min: 0, max: 13 },
    direction: { type: Number, min: 0, max: 13 },
    balance: { type: Number, min: 0, max: 13 },
}, { _id: false });

const bankStatementMapping = new Schema({
    user: { type: Schema.Types.ObjectId, ref: 'registerUser', required: true },
    bankId: { type: Schema.Types.ObjectId, ref: 'bank', required: true },
    schemaVersion: { type: String, enum: SCHEMA_VERSIONS, required: true },
    parserId: { type: String, enum: PARSER_IDS, required: true },
    parserVersion: { type: String, enum: PARSER_VERSIONS, required: true },
    hasHeader: { type: Boolean, required: true },
    signature: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
    columns: { type: [columnStructureSchema], required: true },
    mapping: { type: columnMappingSchema, required: true },
}, { timestamps: true });

bankStatementMapping.index({ user: 1, bankId: 1, signature: 1 }, { unique: true });
bankStatementMapping.index({ user: 1, bankId: 1, updatedAt: -1 });

export const bankStatementMappingModel = mongoose.model('bankStatementMapping', bankStatementMapping);
