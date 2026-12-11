import { Injectable, Logger } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { Redis } from 'ioredis';
import { ENV_VAR } from '../../config/app.config';

/** Stored for codes known not to exist; real values are always http(s) URLs. */
const MISS_MARKER = '';

/**
 * Read-through cache for code → long URL lookups.
 *
 * Redis is purely an optimisation: every method swallows Redis errors and the
 * caller falls back to Postgres, so a Redis outage only costs latency.
 */
@Injectable()
export class UrlCacheService {
    private readonly logger = new Logger(UrlCacheService.name);

    private healthy = true;

    constructor(@InjectRedis() private readonly redis: Redis) {
        // Without an 'error' listener ioredis prints every reconnect failure.
        // Log once per outage instead.
        this.redis.on('error', (err) => {
            if (!this.healthy) return;
            this.healthy = false;
            this.logger.warn(`Redis unavailable, serving from Postgres only: ${err?.message ?? err}`);
        });
        this.redis.on('ready', () => {
            if (this.healthy) return;
            this.healthy = true;
            this.logger.log('Redis connection restored');
        });
    }

    private key(code: string) {
        return `url:${code}`;
    }

    /**
     * `string` → cached long URL, `null` → cached "does not exist",
     * `undefined` → not in cache (or Redis unavailable).
     */
    async get(code: string): Promise<string | null | undefined> {
        try {
            const value = await this.redis.get(this.key(code));
            if (value === null) return undefined;
            return value === MISS_MARKER ? null : value;
        } catch (err) {
            this.warn('get', err);
            return undefined;
        }
    }

    /** Caches a mapping for at most CACHE_TTL, and never past the link's own expiry. */
    async set(code: string, longUrl: string, secondsUntilExpiry: number): Promise<void> {
        const ttl = Math.min(Math.floor(secondsUntilExpiry), ENV_VAR.CACHE_TTL);
        if (ttl <= 0) return;
        try {
            await this.redis.set(this.key(code), longUrl, 'EX', ttl);
        } catch (err) {
            this.warn('set', err);
        }
    }

    /** Remembers briefly that a code does not exist, so repeated misses skip the DB. */
    async setMiss(code: string): Promise<void> {
        if (ENV_VAR.CACHE_MISS_TTL <= 0) return;
        try {
            await this.redis.set(this.key(code), MISS_MARKER, 'EX', ENV_VAR.CACHE_MISS_TTL);
        } catch (err) {
            this.warn('setMiss', err);
        }
    }

    /** Removes a cached entry. Returns false if Redis couldn't be reached. */
    async delete(code: string): Promise<boolean> {
        try {
            await this.redis.del(this.key(code));
            return true;
        } catch (err) {
            this.warn('delete', err);
            return false;
        }
    }

    private warn(op: string, err: unknown) {
        this.logger.warn(`Redis ${op} failed, falling back to Postgres: ${(err as Error)?.message ?? err}`);
    }
}
