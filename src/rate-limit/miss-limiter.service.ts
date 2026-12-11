import { Injectable } from '@nestjs/common';
import { RateLimitStore } from './rate-limit.store';
import { ENV_VAR } from '../config/app.config';

const THROTTLER_NAME = 'miss';

export interface MissBlock {
    /** True while the client is blocked for requesting too many unknown codes. */
    active: boolean;
    /** Seconds until the block ends (0 when not active). */
    retryAfterSeconds: number;
}

export interface MissResult {
    /** True only when this miss pushed the client over the limit; it is now blocked. */
    overLimit: boolean;
    /** Seconds until the block ends (0 when not over the limit). */
    retryAfterSeconds: number;
}

/**
 * Limits how many unknown short codes one client can request per window.
 *
 * Once a client goes over the limit, *every* short-link request from it is
 * rejected until the block ends, not just the misses. Otherwise a code guesser
 * could still tell a redirect (302) from a rejected miss (429) and keep finding
 * valid codes.
 */
@Injectable()
export class MissLimiter {
    constructor(private readonly store: RateLimitStore) { }

    /** Whether the client is currently blocked. Only reads; doesn't count anything. */
    async getBlock(client: string): Promise<MissBlock> {
        if (!ENV_VAR.RATE_LIMIT_ENABLED) return { active: false, retryAfterSeconds: 0 };
        const seconds = await this.store.blockedFor(client, THROTTLER_NAME);
        return { active: seconds > 0, retryAfterSeconds: seconds };
    }

    /**
     * Counts one miss for the client. `overLimit` stays false for the first
     * RATE_LIMIT_MISSES misses in a window; the next one starts a block.
     */
    async recordMiss(client: string): Promise<MissResult> {
        if (!ENV_VAR.RATE_LIMIT_ENABLED) return { overLimit: false, retryAfterSeconds: 0 };
        const { isBlocked, timeToBlockExpire } = await this.store.increment(
            client, ENV_VAR.RATE_LIMIT_WINDOW_MS, ENV_VAR.RATE_LIMIT_MISSES, ENV_VAR.RATE_LIMIT_WINDOW_MS, THROTTLER_NAME,
        );
        return { overLimit: isBlocked, retryAfterSeconds: isBlocked ? timeToBlockExpire : 0 };
    }
}
