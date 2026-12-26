import mongoose from 'mongoose';
import { config } from '../Config/config';
import {
    auditCurrencyTotals,
    migrateLegacyCurrencyData,
    rollbackCurrencyMigration,
} from '../Service/CurrencyMigration';
import { DEFAULT_CURRENCY, isSupportedCurrency } from '../Utils/currency';

async function main() {
    const command = process.argv[2] ?? 'audit';
    const currencyArg = process.argv[3];
    const defaultCurrency = currencyArg && isSupportedCurrency(currencyArg) ? currencyArg : DEFAULT_CURRENCY;

    await mongoose.connect(config.mongoUrl, {
        dbName: 'incomeManagement',
        serverSelectionTimeoutMS: 10_000,
    });

    try {
        if (command === 'audit') {
            console.log(JSON.stringify(await auditCurrencyTotals(), null, 2));
            return;
        }
        if (command === 'migrate') {
            const before = await auditCurrencyTotals();
            const migrated = await migrateLegacyCurrencyData({ defaultCurrency });
            const after = await auditCurrencyTotals();
            console.log(JSON.stringify({ before, migrated, after }, null, 2));
            return;
        }
        if (command === 'rollback') {
            const rolledBack = await rollbackCurrencyMigration();
            const after = await auditCurrencyTotals();
            console.log(JSON.stringify({ rolledBack, after }, null, 2));
            return;
        }
        throw new Error(`Unknown command "${command}". Use audit, migrate [CURRENCY], or rollback.`);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Migration failed');
    process.exitCode = 1;
});
