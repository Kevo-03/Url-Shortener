import { bigint, char, index, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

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
    },
    (t) => [
        index('idx_urls_url_hash_expires_at').on(t.urlHash, t.expiresAt),
        index('idx_urls_expires_at').on(t.expiresAt),
    ],
);

export type Url = typeof urls.$inferSelect;
export type NewUrl = typeof urls.$inferInsert;
