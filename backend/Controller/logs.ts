import { Request, Response } from 'express';
import { readFile } from 'node:fs/promises';
import { config } from '../Config/config';
import { isFileNotFoundError } from '../Utils/http';

export async function getLogs(_req: Request, res: Response): Promise<void> {
    if (!config.adminEmail || res.locals.userEmail.toLowerCase() !== config.adminEmail) {
        res.status(403).json({ Message: 'Forbidden.' });
        return;
    }

    try {
        const data = await readFile('logs.txt', 'utf8');
        res.json({ data: data.split('\n') });
    } catch (error) {
        if (isFileNotFoundError(error)) {
            res.status(404).json({ Message: 'Logs not found.' });
            return;
        }
        throw error;
    }
}
