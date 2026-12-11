import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';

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
    constructor(@InjectDataSource() private readonly db: DataSource) { }

    static hashUrl(longUrl: string): string {
        return createHash('sha256').update(longUrl).digest('hex');
    }

    /** Inserts the mapping; returns false if the code is already taken. */
    async insertIfCodeFree(code: string, longUrl: string, createdAt: Date, expiresAt: Date): Promise<boolean> {
        const rows: unknown[] = await this.db.query(
            `INSERT INTO urls (code, long_url, url_hash, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (code) DO NOTHING
             RETURNING id`,
            [code, longUrl, UrlsRepository.hashUrl(longUrl), createdAt, expiresAt],
        );
        return rows.length === 1;
    }

    async findActiveByCode(code: string, now: Date): Promise<ActiveUrl | null> {
        const rows: { long_url: string; expires_at: Date }[] = await this.db.query(
            `SELECT long_url, expires_at FROM urls WHERE code = $1 AND expires_at > $2`,
            [code, now],
        );
        return rows.length ? { longUrl: rows[0].long_url, expiresAt: rows[0].expires_at } : null;
    }

    /** The still-active code for `longUrl` that lives the longest. */
    async findLongestLivedCode(longUrl: string, now: Date): Promise<ActiveCode | null> {
        const rows: { code: string; expires_at: Date }[] = await this.db.query(
            `SELECT code, expires_at FROM urls
             WHERE url_hash = $1 AND long_url = $2 AND expires_at > $3
             ORDER BY expires_at DESC
             LIMIT 1`,
            [UrlsRepository.hashUrl(longUrl), longUrl, now],
        );
        return rows.length ? { code: rows[0].code, expiresAt: rows[0].expires_at } : null;
    }

    /** Deletes up to `limit` expired rows; returns how many were removed. */
    async deleteExpired(now: Date, limit: number): Promise<number> {
        const [, affected]: [unknown, number] = await this.db.query(
            `DELETE FROM urls WHERE id IN (
                 SELECT id FROM urls WHERE expires_at <= $1 LIMIT $2
             )`,
            [now, limit],
        );
        return affected ?? 0;
    }
}
