import { Response } from 'express';
import { ValidationResult } from 'joi';

/**
 * Validates input with a Joi schema and sends a 400 response if validation fails.
 * Returns the sanitized value on success, or `undefined` when an error response was sent.
 */
export function parseInput<T>(
    validate: (data: unknown) => ValidationResult<T>,
    data: unknown,
    res: Response,
): T | undefined {
    const { error, value } = validate(data);
    if (error) {
        res.status(400).json({ Message: error.details[0].message });
        return undefined;
    }
    return value;
}

/** Returns true if an error is a MongoDB duplicate-key (E11000) error. */
export function isDuplicateKeyError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

/** Returns true if an error indicates a missing file (ENOENT). */
export function isFileNotFoundError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
