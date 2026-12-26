import express, { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './Config/config';
import { userRegisterModel } from './Models/UserRegister';
import { userOtpModel } from './Models/UserRegisterOtp';
import { userAmountModel } from './Models/Amount';
import route from './Routes/Route';
import { sessionModel } from './Models/Session';
import { rateLimitModel } from './Models/RateLimit';
import { bankModel } from './Models/Bank';
import { emailChangeModel } from './Models/EmailChange';
import { statementImportModel } from './Models/StatementImport';
import { statementImportLockModel } from './Models/StatementImportLock';

const importPath = /^\/api\/v1\/transactions\/imports(?:\/|$)/i;
const largeImportPath = /^\/api\/v1\/transactions\/imports(?:\/preview)?\/?$/i;

let databaseConnection: Promise<void> | undefined;
async function connectDatabase(): Promise<void> {
    if (!databaseConnection) {
        databaseConnection = mongoose.connect(config.mongoUrl, { dbName: 'incomeManagement', serverSelectionTimeoutMS: 10_000 })
            .then(async () => {
                await Promise.all([userRegisterModel.init(), userOtpModel.init(), userAmountModel.init(), sessionModel.init(),
                    rateLimitModel.init(), bankModel.init(), emailChangeModel.init(), statementImportModel.init(), statementImportLockModel.init()]);
                console.log('Database connected.');
            })
            .catch(error => {
                databaseConnection = undefined;
                throw error;
            });
    }
    await databaseConnection;
    if (mongoose.connection.readyState !== 1) throw new Error('Database connection unavailable.');
}

export function createApp(ensureDatabase: () => Promise<void> = connectDatabase) {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy || false);
    app.use(helmet());
    app.use(cors({
        origin: (origin, callback) => callback(null, Boolean(origin && config.frontendOrigins.includes(origin))),
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type'],
    }));
    app.use((req, res, next) => {
        const onImport = importPath.test(req.path);
        res.locals.statementImportRequest = onImport;
        res.setHeader('Cache-Control', 'no-store');
        const origin = req.get('Origin');
        const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        if ((origin && !config.frontendOrigins.includes(origin)) || (!safeMethod && (!origin || !config.frontendOrigins.includes(origin)))) {
            res.status(403).json({ Message: 'Request origin is not allowed.', ...(onImport && { code: 'IMPORT_ORIGIN_REQUIRED' }) });
            return;
        }
        if (!safeMethod && req.method !== 'DELETE' && !req.is('application/json')) {
            res.status(415).json({ Message: 'Content-Type must be application/json.', ...(onImport && { code: 'IMPORT_CONTENT_TYPE' }) });
            return;
        }
        next();
    });
    const defaultJson = express.json({ limit: '16kb' });
    const importJson = express.json({ limit: '3mb' });
    app.use((req, res, next) => (req.method === 'POST' && largeImportPath.test(req.path) ? importJson : defaultJson)(req, res, next));
    app.use(cookieParser());
    app.get('/health', async (_req, res) => {
        await ensureDatabase();
        res.json({ status: 'ok' });
    });
    app.use('/api/v1', async (_req, _res, next) => {
        await ensureDatabase();
        next();
    }, route);
    app.use((_req, res) => { res.status(404).json({ Message: 'Route not found.' }); });
    const handleError: ErrorRequestHandler = (error, req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        const onImport = importPath.test(req.path);
        if (error?.type === 'entity.parse.failed') {
            res.status(400).json({ Message: 'Invalid JSON body.', ...(onImport && { code: 'IMPORT_INVALID_JSON' }) });
            return;
        }
        if (error?.type === 'entity.too.large') {
            res.status(413).json({ Message: 'Request body is too large.', ...(onImport && { code: 'IMPORT_BODY_LIMIT' }) });
            return;
        }
        console.error('Request failed:', error instanceof Error ? error.name : 'UnknownError');
        if (onImport) {
            res.status(503).json({ Message: 'The import service is temporarily unavailable. Check import history or try again.', code: 'IMPORT_UNAVAILABLE' });
            return;
        }
        res.status(500).json({ Message: 'Something went wrong.' });
    };
    app.use(handleError);
    return app;
}

const app = createApp();

if (require.main === module) {
    connectDatabase().then(() => {
        const server = app.listen(config.port, () => console.log(`Server is running on port ${config.port}.`));
        server.on('error', error => {
            console.error('Unable to start server:', error.name);
            process.exitCode = 1;
            void mongoose.disconnect();
        });
        const shutdown = () => server.close(() => { void mongoose.disconnect(); });
        process.once('SIGTERM', shutdown);
        process.once('SIGINT', shutdown);
    }).catch(error => {
        console.error('Unable to connect to database:', error instanceof Error ? error.name : 'UnknownError');
        process.exitCode = 1;
        void mongoose.disconnect();
    });
}

export default app;
