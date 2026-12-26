import { Request, RequestHandler, Response } from 'express';
import { confirmImport, ImportError, importHistory, importStatus, previewImport, retryImport } from '../Service/StatementImport';
import { validateAmountId } from '../Validation/ValidateAddAmount';
import { maxImportRows, validateImportHistory, validateImportRequest, validateImportRetry } from '../Validation/ValidateStatementImport';

function importHandler(handle: (req: Request, res: Response) => Promise<void>): RequestHandler {
    return async (req, res, next) => {
        try {
            await handle(req, res);
        } catch (error) {
            if (error instanceof ImportError) {
                res.status(error.status).json({ Message: error.message, code: error.code, ...error.details });
                return;
            }
            next(error);
        }
    };
}

function parseRequest(body: unknown, confirm: boolean) {
    const { error, value } = validateImportRequest(body, confirm);
    if (error?.details.some(issue => issue.type === 'array.max')) {
        throw new ImportError(413, 'IMPORT_ROW_LIMIT', `Choose at most ${maxImportRows} transactions per request.`);
    }
    if (error) throw new ImportError(400, 'IMPORT_INVALID_REQUEST', error.details[0].message);
    return value;
}

function importId(req: Request) {
    const { error, value } = validateAmountId(req.params.importId);
    if (error) throw new ImportError(400, 'IMPORT_INVALID_ID', 'Invalid import ID.');
    return value;
}

export const previewStatementImport = importHandler(async (req, res) => {
    const result = await previewImport(res.locals.userId, parseRequest(req.body, false));
    res.json(result);
});

export const confirmStatementImport = importHandler(async (req, res) => {
    const { status, result } = await confirmImport(res.locals.userId, parseRequest(req.body, true));
    res.status(status).json(result);
});

export const listStatementImports = importHandler(async (req, res) => {
    const { error, value } = validateImportHistory(req.query);
    if (error) throw new ImportError(400, 'IMPORT_INVALID_QUERY', error.details[0].message);
    res.json(await importHistory(res.locals.userId, value.page, value.limit, value.requestId));
});

export const getStatementImport = importHandler(async (req, res) => {
    res.json(await importStatus(res.locals.userId, importId(req)));
});

export const retryStatementImport = importHandler(async (req, res) => {
    if (validateImportRetry(req.body).error) throw new ImportError(400, 'IMPORT_INVALID_REQUEST', 'Send an empty JSON object to retry.');
    res.json(await retryImport(res.locals.userId, importId(req)));
});
