import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lte } from 'drizzle-orm';
import { createHash } from 'crypto';
import { Database, DRIZZLE } from '../../database/database.module';
import { urls } from '../../database/schema';

export interface ActiveUrl {
    longUrl: string;
    expiresAt: Date;
}

export interface ActiveCode {
    code: string;
    expiresAt: Date;
}

/**
 * Postgres is the source of truth. Every read takes `now` explicitly so that
 * expiry is decided by the application clock, never by the DB server clock.
 */
@Injectable()
export class UrlsRepository {
    constructor(@Inject(DRIZZLE) private readonly db: Database) { }

    static hashUrl(longUrl: string): string {
        return createHash('sha256').update(longUrl).digest('hex');
    }

    /** Inserts the mapping; returns false if the code is already taken. */
    async insertIfCodeFree(code: string, longUrl: string, createdAt: Date, expiresAt: Date): Promise<boolean> {
        const inserted = await this.db
            .insert(urls)
            .values({ code, longUrl, urlHash: UrlsRepository.hashUrl(longUrl), createdAt, expiresAt })
            .onConflictDoNothing({ target: urls.code })
            .returning({ id: urls.id });
        return inserted.length === 1;
    }

    async findActiveByCode(code: string, now: Date): Promise<ActiveUrl | null> {
        const [row] = await this.db
            .select({ longUrl: urls.longUrl, expiresAt: urls.expiresAt })
            .from(urls)
            .where(and(eq(urls.code, code), gt(urls.expiresAt, now)))
            .limit(1);
        return row ?? null;
    }

    /** The still-active code for `longUrl` that lives the longest. */
    async findLongestLivedCode(longUrl: string, now: Date): Promise<ActiveCode | null> {
        const [row] = await this.db
            .select({ code: urls.code, expiresAt: urls.expiresAt })
            .from(urls)
            .where(and(
                eq(urls.urlHash, UrlsRepository.hashUrl(longUrl)),
                eq(urls.longUrl, longUrl),
                gt(urls.expiresAt, now),
            ))
            .orderBy(desc(urls.expiresAt))
            .limit(1);
        return row ?? null;
    }

    /** Deletes up to `limit` expired rows; returns how many were removed. */
    async deleteExpired(now: Date, limit: number): Promise<number> {
        // Postgres has no DELETE ... LIMIT, so pick the batch in a subquery.
        const batch = this.db
            .select({ id: urls.id })
            .from(urls)
            .where(lte(urls.expiresAt, now))
            .limit(limit);
        const result = await this.db.delete(urls).where(inArray(urls.id, batch));
        return result.rowCount ?? 0;
    }
}
