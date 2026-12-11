import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { UrlsRepository } from './repository/url-shortener.repository';
import { UrlCacheService } from './cache/url-cache.service';
import { nanoid } from 'nanoid'
import { ENV_VAR } from '../config/app.config';
import { CODE_LEN, MAX_ATTEMPTS } from '../config/var.config';

const DEFAULT_TTL = ENV_VAR.DEFAULT_TTL;
/** nanoid's alphabet; anything else can't be one of our codes, so skip cache and DB. */
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** Paths owned by other routes; a generated code must never collide with them. */
const RESERVED_CODES = new Set(['admin']);

/** False for things like `favicon.ico` that can never be a short code. */
export const isWellFormedCode = (code: string) => CODE_PATTERN.test(code);

const secondsBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / 1000);

@Injectable()
export class UrlsService {
    private readonly logger = new Logger(UrlsService.name);
    constructor(private repo: UrlsRepository, private cache: UrlCacheService) { }

    async shorten(longUrl: string, ttl = DEFAULT_TTL) {
        const createdAt = new Date();
        const expiresAt = new Date(createdAt.getTime() + ttl * 1000);

        for (let i = 0; i < MAX_ATTEMPTS; i++) {
            const code = nanoid(CODE_LEN);
            if (RESERVED_CODES.has(code.toLowerCase())) continue;
            if (await this.repo.insertIfCodeFree(code, longUrl, createdAt, expiresAt)) {
                // Write-through: also overwrites any cached "not found" for this code.
                await this.cache.set(code, longUrl, ttl);
                this.logger.debug(`Mapped ${code} (${ttl}s) → ${longUrl}`);
                return { code, ttl };
            }
        }

        throw new ServiceUnavailableException('Failed to generate unique short code');
    }

    async resolve(code: string): Promise<string | null> {
        if (!isWellFormedCode(code)) return null;

        const cached = await this.cache.get(code);
        if (cached !== undefined) return cached;

        const now = new Date();
        const hit = await this.repo.findActiveByCode(code, now);
        if (!hit) {
            await this.cache.setMiss(code);
            return null;
        }

        await this.cache.set(code, hit.longUrl, secondsBetween(now, hit.expiresAt));
        return hit.longUrl;
    }

    async findExisting(longUrl: string) {
        const now = new Date();
        const hit = await this.repo.findLongestLivedCode(longUrl, now);
        if (!hit) return null;
        return { code: hit.code, ttl: secondsBetween(now, hit.expiresAt) };
    }
}
