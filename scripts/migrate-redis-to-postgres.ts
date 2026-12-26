/**
 * One-off import of links stored by the old Redis-only version into Postgres.
 *
 *   OLD_REDIS_URI=redis://old-host:6379/0 DATABASE_URL=postgres://... pnpm migrate:redis-to-postgres
 *
 * Reads every `short:<code>` key with its remaining TTL and inserts it with the
 * same expiry. Safe to re-run: existing codes are skipped. The old `reverse:*`
 * sets are not needed; lookups by URL are served from Postgres now.
 */
import Redis from 'ioredis';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ENV_VAR } from '../src/config/app.config';
import { runMigrations } from '../src/database/migrate';
import * as schema from '../src/database/schema';
import { UrlsRepository } from '../src/url-shortener/repository/url-shortener.repository';

const BATCH = 500;

async function main() {
    const redisUri = process.env.OLD_REDIS_URI ?? ENV_VAR.REDIS_URI;
    if (!redisUri) throw new Error('Set OLD_REDIS_URI to the Redis instance holding the old data');

    if (!ENV_VAR.DATABASE_URL) throw new Error('Set DATABASE_URL to the target Postgres');

    const redis = new Redis(redisUri);
    const pool = new Pool({ connectionString: ENV_VAR.DATABASE_URL });
    await runMigrations(pool);
    const repo = new UrlsRepository(drizzle(pool, { schema }));

    let scanned = 0, imported = 0, skipped = 0;
    const now = new Date();

    let cursor = '0';
    do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', 'short:*', 'COUNT', BATCH);
        cursor = next;
        if (keys.length === 0) continue;

        const pipe = redis.pipeline();
        keys.forEach((k) => pipe.get(k).pttl(k));
        const replies = (await pipe.exec()) ?? [];

        for (let i = 0; i < keys.length; i++) {
            scanned++;
            const longUrl = replies[i * 2]?.[1] as string | null;
            const pttl = replies[i * 2 + 1]?.[1] as number;
            if (!longUrl || pttl === -2) { skipped++; continue; } // vanished meanwhile

            // -1 = no expiry (never written by the old code, but be safe).
            const ttlMs = pttl === -1 ? ENV_VAR.DEFAULT_TTL * 1000 : pttl;
            const code = keys[i].slice('short:'.length);
            const ok = await repo.insertIfCodeFree(code, longUrl, now, new Date(now.getTime() + ttlMs));
            if (ok) imported++;
            else skipped++;
        }
        console.log(`scanned=${scanned} imported=${imported} skipped=${skipped}`);
    } while (cursor !== '0');

    console.log(`Done. Imported ${imported} of ${scanned} links (${skipped} skipped).`);
    await redis.quit();
    await pool.end();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
