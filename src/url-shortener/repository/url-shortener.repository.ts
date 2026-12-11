import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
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
 *
 * Expired rows are kept, not deleted: their history stays available for
 * analytics, and since `code` is unique an expired code is never reused.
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
            .where(and(eq(urls.code, code), gt(urls.expiresAt, now), isNull(urls.disabledAt)))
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
                isNull(urls.disabledAt),
            ))
            .orderBy(desc(urls.expiresAt))
            .limit(1);
        return row ?? null;
    }

    /**
     * Disables (keeping the first disable time) or re-enables a link.
     * Returns false if there is no link with this code.
     */
    async setDisabled(code: string, disabled: boolean, now: Date): Promise<boolean> {
        const updated = await this.db
            .update(urls)
            .set({ disabledAt: disabled ? sql`coalesce(${urls.disabledAt}, ${now})` : null })
            .where(eq(urls.code, code))
            .returning({ id: urls.id });
        return updated.length === 1;
    }
}
