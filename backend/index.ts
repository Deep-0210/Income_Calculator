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

let databaseConnection: Promise<void> | undefined;
async function connectDatabase(): Promise<void> {
    if (!databaseConnection) {
        databaseConnection = mongoose.connect(config.mongoUrl, { dbName: 'incomeManagement', serverSelectionTimeoutMS: 10_000 })
            .then(async () => {
                await Promise.all([userRegisterModel.init(), userOtpModel.init(), userAmountModel.init(), sessionModel.init(), rateLimitModel.init(), bankModel.init(), emailChangeModel.init()]);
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
        res.setHeader('Cache-Control', 'no-store');
        const origin = req.get('Origin');
        const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        if ((origin && !config.frontendOrigins.includes(origin)) || (!safeMethod && (!origin || !config.frontendOrigins.includes(origin)))) {
            res.status(403).json({ Message: 'Request origin is not allowed.' });
            return;
        }
        if (!safeMethod && req.method !== 'DELETE' && !req.is('application/json')) {
            res.status(415).json({ Message: 'Content-Type must be application/json.' });
            return;
        }
        next();
    });
    app.use(express.json({ limit: '16kb' }));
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
    const handleError: ErrorRequestHandler = (error, _req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        if (error?.type === 'entity.parse.failed') {
            res.status(400).json({ Message: 'Invalid JSON body.' });
            return;
        }
        if (error?.type === 'entity.too.large') {
            res.status(413).json({ Message: 'Request body is too large.' });
            return;
        }
        console.error('Request failed:', error instanceof Error ? error.name : 'UnknownError');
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
