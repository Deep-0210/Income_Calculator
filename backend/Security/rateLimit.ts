import { createHmac } from 'node:crypto';
import { Store, Options } from 'express-rate-limit';
import { config } from '../Config/config';
import { rateLimitModel } from '../Models/RateLimit';

export class MongoRateLimitStore implements Store {
    private windowMs = 15 * 60 * 1000;
    readonly localKeys = false;

    constructor(readonly prefix: string) {}

    init(options: Options): void {
        this.windowMs = options.windowMs;
    }

    private windowKey(key: string) {
        const start = Math.floor(Date.now() / this.windowMs) * this.windowMs;
        const id = createHmac('sha256', config.jwtSecret).update(`${this.prefix}:${start}:${key}`).digest('hex');
        return { id, expiresAt: new Date(start + this.windowMs) };
    }

    async increment(key: string) {
        const { id, expiresAt } = this.windowKey(key);
        const update = { $inc: { hits: 1 }, $setOnInsert: { expiresAt } };
        let counter;
        try {
            counter = await rateLimitModel.findByIdAndUpdate(id, update, { upsert: true, returnDocument: 'after' });
        } catch (error) {
            if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 11000) throw error;
            counter = await rateLimitModel.findByIdAndUpdate(id, { $inc: { hits: 1 } }, { returnDocument: 'after' });
        }
        if (!counter) throw new Error('Rate limit counter unavailable');
        return { totalHits: counter.hits, resetTime: expiresAt };
    }

    async decrement(key: string): Promise<void> {
        await rateLimitModel.updateOne({ _id: this.windowKey(key).id, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
    }

    async resetKey(key: string): Promise<void> {
        await rateLimitModel.deleteOne({ _id: this.windowKey(key).id });
    }
}
