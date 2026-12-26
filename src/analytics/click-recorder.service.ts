import {
    BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleInit,
} from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { ENV_VAR } from '../config/app.config';
import { Database, DRIZZLE } from '../database/database.module';
import { clicks, NewClick, urls } from '../database/schema';
import { parseUserAgent, referrerHost, visitorHash } from './click-enrichment';

/** What the redirect handler captures: raw request facts, nothing computed yet. */
export interface RawClick {
    code: string;
    clickedAt: Date;
    /** Client IP (IPv6 grouped per /64). Kept in memory only, never stored. */
    ip: string;
    userAgent?: string;
    referer?: string;
}

/**
 * Buffers clicks in memory and writes them to Postgres in batches, so a
 * redirect never waits on the database.
 *
 * `flush()` is the insert. It runs:
 *  - every ANALYTICS_FLUSH_INTERVAL_MS (timer),
 *  - as soon as ANALYTICS_BATCH_SIZE clicks are waiting (size),
 *  - when the app shuts down (so redeploys don't lose clicks).
 *
 * If an insert fails, the batch goes back into the buffer for the next flush.
 * The buffer is capped at ANALYTICS_MAX_BUFFER; beyond that, clicks are
 * dropped and counted rather than growing memory without bound.
 */
@Injectable()
export class ClickRecorder implements OnModuleInit, OnApplicationBootstrap, BeforeApplicationShutdown {
    private readonly logger = new Logger(ClickRecorder.name);
    private buffer: RawClick[] = [];
    private flushing: Promise<void> | null = null;
    private timer?: NodeJS.Timeout;
    private droppedCount = 0;

    constructor(@Inject(DRIZZLE) private readonly db: Database) { }

    onModuleInit() {
        if (ENV_VAR.ANALYTICS_ENABLED && !ENV_VAR.ANALYTICS_SECRET) {
            throw new Error('ANALYTICS_SECRET must be set (or set ANALYTICS_ENABLED=false)');
        }
    }

    onApplicationBootstrap() {
        if (!ENV_VAR.ANALYTICS_ENABLED) return;
        this.timer = setInterval(() => void this.flush(), ENV_VAR.ANALYTICS_FLUSH_INTERVAL_MS);
        this.timer.unref();
    }

    // Runs before onApplicationShutdown hooks, so the DB pool is still open.
    async beforeApplicationShutdown() {
        if (this.timer) clearInterval(this.timer);
        await this.flush();
        if (this.buffer.length > 0) {
            this.logger.error(`Shutting down with ${this.buffer.length} clicks that could not be saved`);
        }
    }

    /** Called after the redirect is sent. Synchronous and cheap; never touches the DB. */
    record(click: RawClick): void {
        if (!ENV_VAR.ANALYTICS_ENABLED) return;
        if (this.buffer.length >= ENV_VAR.ANALYTICS_MAX_BUFFER) {
            this.drop(1);
            return;
        }
        this.buffer.push(click);
        if (this.buffer.length >= ENV_VAR.ANALYTICS_BATCH_SIZE) void this.flush();
    }

    /** Writes everything buffered. If a flush is already running, returns that one. */
    flush(): Promise<void> {
        if (!this.flushing) {
            this.flushing = this.drain().finally(() => (this.flushing = null));
        }
        return this.flushing;
    }

    /** Clicks waiting to be written. */
    get pending(): number {
        return this.buffer.length;
    }

    /** Clicks dropped because the buffer was full. */
    get dropped(): number {
        return this.droppedCount;
    }

    /** Writes batch after batch until the buffer is empty, or stops at the first failure. */
    private async drain(): Promise<void> {
        while (this.buffer.length > 0) {
            // Take from the front; clicks arriving meanwhile are appended behind it.
            const batch = this.buffer.splice(0, ENV_VAR.ANALYTICS_BATCH_SIZE);
            try {
                await this.write(batch);
            } catch (err) {
                this.requeue(batch);
                this.logger.warn(`Saving ${batch.length} clicks failed, will retry: ${(err as Error)?.message ?? err}`);
                return;
            }
        }
    }

    private async write(batch: RawClick[]): Promise<void> {
        // Codes are never reused, so code → id is stable; one query per batch.
        const codes = [...new Set(batch.map((c) => c.code))];
        const found = await this.db
            .select({ id: urls.id, code: urls.code })
            .from(urls)
            .where(inArray(urls.code, codes));
        const idByCode = new Map(found.map((r) => [r.code, r.id]));

        const secret = ENV_VAR.ANALYTICS_SECRET!;
        const rows: NewClick[] = [];
        for (const click of batch) {
            const urlId = idByCode.get(click.code);
            if (urlId === undefined) continue; // link row gone; nothing to attach the click to
            const ua = parseUserAgent(click.userAgent);
            rows.push({
                urlId,
                clickedAt: click.clickedAt,
                referrerHost: referrerHost(click.referer),
                browser: ua.browser,
                os: ua.os,
                device: ua.device,
                isBot: ua.isBot,
                visitorHash: visitorHash(secret, click.clickedAt, click.ip, click.userAgent),
            });
        }
        if (rows.length > 0) await this.db.insert(clicks).values(rows);
    }

    /** Puts a failed batch back at the front, keeping within the buffer cap. */
    private requeue(batch: RawClick[]) {
        const merged = [...batch, ...this.buffer];
        const max = ENV_VAR.ANALYTICS_MAX_BUFFER;
        if (merged.length > max) this.drop(merged.length - max);
        this.buffer = merged.slice(0, max);
    }

    private drop(count: number) {
        // Log the first drop of each burst, then every 1000th, to avoid log floods.
        if (this.droppedCount === 0 || Math.floor((this.droppedCount + count) / 1000) > Math.floor(this.droppedCount / 1000)) {
            this.logger.warn(`Click buffer full (${ENV_VAR.ANALYTICS_MAX_BUFFER}); dropped ${this.droppedCount + count} clicks so far`);
        }
        this.droppedCount += count;
    }
}
