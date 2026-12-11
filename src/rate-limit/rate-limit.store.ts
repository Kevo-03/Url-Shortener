import { Injectable, Logger } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';

/** Not exported from the package root, so derive it from the public interface. */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

const toSeconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

/**
 * Fixed-window rate-limit counters, shared across app instances through Redis.
 *
 * A client may make `limit` requests per window of `ttl` ms. The request that
 * goes over the limit starts a block of `blockDuration` ms, during which every
 * request is rejected.
 *
 * Redis stays "safe to lose": if it is unreachable, counting falls back to an
 * in-memory store, so limits still apply per instance instead of failing
 * requests or switching rate limiting off.
 */
@Injectable()
export class RateLimitStore implements ThrottlerStorage {
    private readonly logger = new Logger(RateLimitStore.name);
    private readonly memory = new MemoryWindowStore();
    private redisHealthy = true;

    constructor(@InjectRedis() private readonly redis: Redis) { }

    async increment(
        key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string,
    ): Promise<ThrottlerStorageRecord> {
        const { hitKey, blockKey } = this.keys(key, throttlerName);
        try {
            const record = await this.redisIncrement(hitKey, blockKey, ttl, limit, blockDuration);
            this.markRedis(true);
            return record;
        } catch (err) {
            this.markRedis(false, err);
            return this.memory.increment(hitKey, blockKey, ttl, limit, blockDuration);
        }
    }

    /** Seconds left on an active block for this key, or 0 if not blocked. Doesn't count a hit. */
    async blockedFor(key: string, throttlerName: string): Promise<number> {
        const { blockKey } = this.keys(key, throttlerName);
        try {
            const ms = await this.redis.pttl(blockKey);
            this.markRedis(true);
            return toSeconds(ms);
        } catch (err) {
            this.markRedis(false, err);
            return toSeconds(this.memory.blockRemaining(blockKey));
        }
    }

    private keys(key: string, throttlerName: string) {
        const base = `rl:${throttlerName}:${key}`;
        return { hitKey: `${base}:hits`, blockKey: `${base}:blocked` };
    }

    private async redisIncrement(
        hitKey: string, blockKey: string, ttl: number, limit: number, blockDuration: number,
    ): Promise<ThrottlerStorageRecord> {
        // SET NX gives the counter its window TTL when the window starts; INCR keeps it.
        const replies = await this.redis
            .multi()
            .set(hitKey, '0', 'PX', ttl, 'NX')
            .incr(hitKey)
            .pttl(hitKey)
            .pttl(blockKey)
            .exec();
        if (!replies) throw new Error('rate limit transaction aborted');
        const err = replies.find(([e]) => e)?.[0];
        if (err) throw err;

        const hits = replies[1][1] as number;
        const windowMs = replies[2][1] as number;
        let blockMs = replies[3][1] as number;

        if (blockMs <= 0 && hits > limit) {
            blockMs = blockDuration > 0 ? blockDuration : windowMs;
            await this.redis.set(blockKey, '1', 'PX', blockMs);
        }
        return record(hits, windowMs, blockMs);
    }

    private markRedis(healthy: boolean, err?: unknown) {
        if (healthy === this.redisHealthy) return;
        this.redisHealthy = healthy;
        if (healthy) this.logger.log('Redis restored, rate limits are shared across instances again');
        else this.logger.warn(`Redis unavailable, rate limiting per instance in memory: ${(err as Error)?.message ?? err}`);
    }
}

function record(hits: number, windowMs: number, blockMs: number): ThrottlerStorageRecord {
    const isBlocked = blockMs > 0;
    return {
        totalHits: hits,
        timeToExpire: toSeconds(windowMs),
        isBlocked,
        timeToBlockExpire: isBlocked ? toSeconds(blockMs) : 0,
    };
}

/** Same semantics as the Redis path, kept in process memory. */
class MemoryWindowStore {
    private readonly windows = new Map<string, { hits: number; expiresAt: number }>();
    private readonly blocks = new Map<string, number>(); // key → expiresAt
    private lastSweep = 0;

    increment(hitKey: string, blockKey: string, ttl: number, limit: number, blockDuration: number): ThrottlerStorageRecord {
        const now = Date.now();
        this.sweep(now);

        let window = this.windows.get(hitKey);
        if (!window || window.expiresAt <= now) {
            window = { hits: 0, expiresAt: now + ttl };
            this.windows.set(hitKey, window);
        }
        window.hits++;

        let blockMs = this.blockRemaining(blockKey, now);
        if (blockMs <= 0 && window.hits > limit) {
            blockMs = blockDuration > 0 ? blockDuration : window.expiresAt - now;
            this.blocks.set(blockKey, now + blockMs);
        }
        return record(window.hits, window.expiresAt - now, blockMs);
    }

    blockRemaining(blockKey: string, now = Date.now()): number {
        const expiresAt = this.blocks.get(blockKey);
        return expiresAt && expiresAt > now ? expiresAt - now : 0;
    }

    /** Drops expired entries at most once a minute, so memory stays bounded. */
    private sweep(now: number) {
        if (now - this.lastSweep < 60_000) return;
        this.lastSweep = now;
        for (const [k, w] of this.windows) if (w.expiresAt <= now) this.windows.delete(k);
        for (const [k, exp] of this.blocks) if (exp <= now) this.blocks.delete(k);
    }
}
