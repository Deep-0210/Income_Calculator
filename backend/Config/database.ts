import { userAmountModel } from '../Models/Amount';
import { bankModel } from '../Models/Bank';
import { bankStatementMappingModel } from '../Models/BankStatementMapping';
import { emailChangeModel } from '../Models/EmailChange';
import { rateLimitModel } from '../Models/RateLimit';
import { sessionModel } from '../Models/Session';
import { statementImportModel } from '../Models/StatementImport';
import { statementImportLockModel } from '../Models/StatementImportLock';
import { userRegisterModel } from '../Models/UserRegister';
import { userOtpModel } from '../Models/UserRegisterOtp';

export const databaseOptions = { dbName: 'incomeManagement', serverSelectionTimeoutMS: 10_000 };

export const indexedModels = [
    userRegisterModel,
    userOtpModel,
    userAmountModel,
    sessionModel,
    rateLimitModel,
    bankModel,
    bankStatementMappingModel,
    emailChangeModel,
    statementImportModel,
    statementImportLockModel,
];
