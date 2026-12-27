import 'dotenv/config';
import mongoose from 'mongoose';
import { databaseOptions, indexedModels } from '../Config/database';

async function main() {
    const mongoUrl = process.env.MONGO_CONNECT_URL;
    if (!mongoUrl) {
        console.error('MONGO_CONNECT_URL must be configured.');
        process.exitCode = 1;
        return;
    }

    try {
        await mongoose.connect(mongoUrl, { ...databaseOptions, autoIndex: false, autoCreate: false });
        // Build the declared indexes while preserving indexes managed outside the app.
        await Promise.all(indexedModels.map(model => model.createIndexes()));
        console.log(`Database indexes are ready for ${indexedModels.length} models.`);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error('Unable to build database indexes:', error instanceof Error ? error.name : 'UnknownError');
    process.exitCode = 1;
});
