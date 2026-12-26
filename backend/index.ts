import express, { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './Config/config';
import route from './Routes/Route';
import { userRegisterModel } from './Models/UserRegister';
import { userOtpModel } from './Models/UserRegisterOtp';
import { userAmountModel } from './Models/Amount';
import { sessionModel } from './Models/Session';
import { rateLimitModel } from './Models/RateLimit';
import { bankModel } from './Models/Bank';
import { bankStatementMappingModel } from './Models/BankStatementMapping';
import { emailChangeModel } from './Models/EmailChange';
import { statementImportModel } from './Models/StatementImport';
import { statementImportLockModel } from './Models/StatementImportLock';

const IMPORT_PATH = /^\/api\/v1\/transactions\/imports(?:\/|$)/i;
const LARGE_IMPORT_POST_PATH = /^\/api\/v1\/transactions\/imports(?:\/preview)?\/?$/i;
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

let databaseConnection: Promise<void> | undefined;

async function connectDatabase(): Promise<void> {
  if (!databaseConnection) {
    databaseConnection = mongoose
      .connect(config.mongoUrl, {
        dbName: 'incomeManagement',
        serverSelectionTimeoutMS: 10_000,
      })
      .then(async () => {
        // Ensure indexes exist before handling requests.
        await Promise.all([
          userRegisterModel.init(),
          userOtpModel.init(),
          userAmountModel.init(),
          sessionModel.init(),
          rateLimitModel.init(),
          bankModel.init(),
          bankStatementMappingModel.init(),
          emailChangeModel.init(),
          statementImportModel.init(),
          statementImportLockModel.init(),
        ]);
        console.log('Database connected.');
      })
      .catch(error => {
        databaseConnection = undefined;
        throw error;
      });
  }

  await databaseConnection;
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Database connection unavailable.');
  }
}

/** Rejects untrusted origins (CSRF protection) and non-JSON mutation payloads. */
const enforceOriginAndContentType: RequestHandler = (req, res, next) => {
  const isImportRoute = IMPORT_PATH.test(req.path);
  res.locals.statementImportRequest = isImportRoute;
  res.setHeader('Cache-Control', 'no-store');

  const origin = req.get('Origin');
  const isSafeMethod = SAFE_HTTP_METHODS.has(req.method);
  const isAllowedOrigin = Boolean(origin && config.frontendOrigins.includes(origin));

  // Safe methods only reject untrusted origins if provided; mutations always require a trusted Origin header.
  if ((origin && !isAllowedOrigin) || (!isSafeMethod && !isAllowedOrigin)) {
    res.status(403).json({
      Message: 'Request origin is not allowed.',
      ...(isImportRoute && { code: 'IMPORT_ORIGIN_REQUIRED' }),
    });
    return;
  }

  if (!isSafeMethod && req.method !== 'DELETE' && !req.is('application/json')) {
    res.status(415).json({
      Message: 'Content-Type must be application/json.',
      ...(isImportRoute && { code: 'IMPORT_CONTENT_TYPE' }),
    });
    return;
  }

  next();
};

const defaultJsonParser = express.json({ limit: '16kb' });
const importJsonParser = express.json({ limit: '3mb' });

/** Allows up to 3 MB for statement import previews/confirmations while keeping other routes at 16 KB. */
const selectJsonParser: RequestHandler = (req, res, next) => {
  const useLargeLimit = req.method === 'POST' && LARGE_IMPORT_POST_PATH.test(req.path);
  const parser = useLargeLimit ? importJsonParser : defaultJsonParser;
  parser(req, res, next);
};

const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const isImportRoute = IMPORT_PATH.test(req.path);
  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({
      Message: 'Invalid JSON body.',
      ...(isImportRoute && { code: 'IMPORT_INVALID_JSON' }),
    });
    return;
  }

  if (error?.type === 'entity.too.large') {
    res.status(413).json({
      Message: 'Request body is too large.',
      ...(isImportRoute && { code: 'IMPORT_BODY_LIMIT' }),
    });
    return;
  }

  console.error('Request failed:', error instanceof Error ? error.name : 'UnknownError');
  if (isImportRoute) {
    res.status(503).json({
      Message: 'The import service is temporarily unavailable. Check import history or try again.',
      code: 'IMPORT_UNAVAILABLE',
    });
    return;
  }

  res.status(500).json({ Message: 'Something went wrong.' });
};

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
  app.use(enforceOriginAndContentType);
  app.use(selectJsonParser);
  app.use(cookieParser());

  app.get('/health', async (_req, res) => {
    await ensureDatabase();
    res.json({ status: 'ok' });
  });

  app.use('/api/v1', async (_req, _res, next) => {
    await ensureDatabase();
    next();
  }, route);

  app.use((_req, res) => {
    res.status(404).json({ Message: 'Route not found.' });
  });
  app.use(errorHandler);

  return app;
}

const app = createApp();

if (require.main === module) {
  connectDatabase()
    .then(() => {
      const server = app.listen(config.port, () => {
        console.log(`Server is running on port ${config.port}.`);
      });
      server.on('error', error => {
        console.error('Unable to start server:', error.name);
        process.exitCode = 1;
        void mongoose.disconnect();
      });

      const shutdown = () => server.close(() => { void mongoose.disconnect(); });
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
    })
    .catch(error => {
      console.error('Unable to connect to database:', error instanceof Error ? error.name : 'UnknownError');
      process.exitCode = 1;
      void mongoose.disconnect();
    });
}

export default app;
