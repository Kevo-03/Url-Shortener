import { bigint, boolean, char, index, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

export const urls = pgTable(
    'urls',
    {
        id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
        code: varchar('code', { length: 32 }).notNull().unique('uq_urls_code'),
        longUrl: text('long_url').notNull(),
        /** sha256(long_url) in hex: keeps the lookup index small even for very long URLs. */
        urlHash: char('url_hash', { length: 64 }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        /** Set by an admin to take a link down (e.g. phishing). Disabled links never redirect. */
        disabledAt: timestamp('disabled_at', { withTimezone: true }),
    },
    (t) => [index('idx_urls_url_hash_expires_at').on(t.urlHash, t.expiresAt)],
);

/** One row per successful redirect. Written in batches by ClickRecorder. */
export const clicks = pgTable(
    'clicks',
    {
        id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
        urlId: bigint('url_id', { mode: 'number' })
            .notNull()
            .references(() => urls.id, { onDelete: 'cascade' }),
        clickedAt: timestamp('clicked_at', { withTimezone: true }).notNull(),
        /** Host of the Referer header only (e.g. `t.co`); full URLs can carry personal data. */
        referrerHost: varchar('referrer_host', { length: 255 }),
        browser: varchar('browser', { length: 64 }),
        os: varchar('os', { length: 64 }),
        /** mobile, tablet, desktop, ... (null when unknown) */
        device: varchar('device', { length: 32 }),
        /** ISO 3166-1 alpha-2. Not filled yet. */
        country: char('country', { length: 2 }),
        /** Keyed hash of day + IP + User-Agent: counts unique visitors per day without storing IPs. */
        visitorHash: char('visitor_hash', { length: 32 }).notNull(),
        isBot: boolean('is_bot').notNull().default(false),
    },
    (t) => [
        index('idx_clicks_url_id_clicked_at').on(t.urlId, t.clickedAt),
        index('idx_clicks_clicked_at').on(t.clickedAt),
    ],
);

export type Url = typeof urls.$inferSelect;
export type NewUrl = typeof urls.$inferInsert;
export type Click = typeof clicks.$inferSelect;
export type NewClick = typeof clicks.$inferInsert;
