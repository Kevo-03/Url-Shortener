import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, ilike, isNotNull, isNull, lt, lte, or, SQL, sql } from 'drizzle-orm';
import { Database, DRIZZLE } from '../database/database.module';
import { PgColumn } from 'drizzle-orm/pg-core';
import { clicks, urls } from '../database/schema';
import { ENV_VAR } from '../config/app.config';
import { DayRange, daysOf } from './admin-query';

export const LINK_STATUSES = ['all', 'active', 'expired', 'disabled'] as const;
export type LinkStatusFilter = (typeof LINK_STATUSES)[number];
export const LINK_SORTS = ['created', 'clicks'] as const;
export type LinkSort = (typeof LINK_SORTS)[number];

export interface CountByValue {
    /** null means unknown (or, for referrers, a direct visit / no Referer header). */
    value: string | null;
    clicks: number;
}

export interface DayPoint {
    day: string;
    clicks: number;
    /** Distinct visitor hashes that day. Hashes rotate daily, so this is only meaningful per day. */
    uniqueVisitors: number;
}

export type LinkStatus = 'active' | 'expired' | 'disabled';

/** Disabled wins over expired: a taken-down link reads as disabled either way. */
export function statusOf(link: { expiresAt: Date; disabledAt: Date | null }, now = new Date()): LinkStatus {
    if (link.disabledAt) return 'disabled';
    return link.expiresAt > now ? 'active' : 'expired';
}

const BREAKDOWN_LIMIT = 10;
const countAll = sql<number>`count(*)::int`;

/** `%` and `_` are wildcards in LIKE; escape them so a search for "50%" means that text. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Read-only statistics for the admin API. Everything is computed from raw
 * clicks with indexed range queries; days are UTC days.
 */
@Injectable()
export class AdminStatsService {
    constructor(@Inject(DRIZZLE) private readonly db: Database) { }

    async overview(range: DayRange, includeBots: boolean) {
        const inRange = this.clickFilter(range, includeBots);
        const now = new Date();

        const [linkTotals, clickTotals, perDay, topLinks, referrers, browsers, os, devices] = await Promise.all([
            this.db
                .select({
                    links: countAll,
                    activeLinks: sql<number>`count(*) filter (where ${urls.expiresAt} > ${now} and ${urls.disabledAt} is null)::int`,
                    disabledLinks: sql<number>`count(*) filter (where ${urls.disabledAt} is not null)::int`,
                })
                .from(urls),
            this.db
                .select({
                    clicks: sql<number>`count(*) filter (where ${includeBots ? sql`true` : sql`not ${clicks.isBot}`})::int`,
                    botClicks: sql<number>`count(*) filter (where ${clicks.isBot})::int`,
                })
                .from(clicks)
                .where(this.clickFilter(range, true)),
            this.clicksPerDay(range, inRange),
            this.db
                .select({ code: urls.code, longUrl: urls.longUrl, clicks: countAll })
                .from(clicks)
                .innerJoin(urls, eq(clicks.urlId, urls.id))
                .where(inRange)
                .groupBy(urls.id)
                .orderBy(desc(countAll), asc(urls.code))
                .limit(BREAKDOWN_LIMIT),
            this.breakdown(clicks.referrerHost, inRange),
            this.breakdown(clicks.browser, inRange),
            this.breakdown(clicks.os, inRange),
            this.breakdown(clicks.device, inRange),
        ]);

        return {
            range: { from: range.fromDay, to: range.toDay },
            includeBots,
            totals: { ...linkTotals[0], ...clickTotals[0] },
            clicksPerDay: perDay,
            topLinks: topLinks.map((l) => ({ ...l, shortUrl: this.shortUrl(l.code) })),
            referrers,
            browsers,
            os,
            devices,
        };
    }

    async links(opts: {
        q?: string; status: LinkStatusFilter; sort: LinkSort; page: number; pageSize: number; includeBots: boolean;
    }) {
        const now = new Date();

        // Click count + last click per link, as a subquery joined onto urls.
        const stats = this.db
            .select({
                urlId: clicks.urlId,
                clicks: sql<number>`count(*)::int`.as('clicks'),
                lastClickAt: sql`max(${clicks.clickedAt})`.mapWith(clicks.clickedAt).as('last_click_at'),
            })
            .from(clicks)
            .where(opts.includeBots ? undefined : eq(clicks.isBot, false))
            .groupBy(clicks.urlId)
            .as('stats');

        const q = opts.q?.trim();
        const where = and(
            q ? or(eq(urls.code, q), ilike(urls.longUrl, `%${escapeLike(q)}%`)) : undefined,
            opts.status === 'active' ? and(gt(urls.expiresAt, now), isNull(urls.disabledAt)) : undefined,
            opts.status === 'expired' ? and(lte(urls.expiresAt, now), isNull(urls.disabledAt)) : undefined,
            opts.status === 'disabled' ? isNotNull(urls.disabledAt) : undefined,
        );
        const clickCount = sql<number>`coalesce(${stats.clicks}, 0)`;

        const [rows, total] = await Promise.all([
            this.db
                .select({
                    code: urls.code,
                    longUrl: urls.longUrl,
                    createdAt: urls.createdAt,
                    expiresAt: urls.expiresAt,
                    disabledAt: urls.disabledAt,
                    clicks: clickCount,
                    lastClickAt: stats.lastClickAt,
                })
                .from(urls)
                .leftJoin(stats, eq(stats.urlId, urls.id))
                .where(where)
                .orderBy(...(opts.sort === 'clicks' ? [desc(clickCount), desc(urls.id)] : [desc(urls.id)]))
                .limit(opts.pageSize)
                .offset((opts.page - 1) * opts.pageSize),
            this.db.select({ n: countAll }).from(urls).where(where),
        ]);

        return {
            page: opts.page,
            pageSize: opts.pageSize,
            total: total[0].n,
            includeBots: opts.includeBots,
            links: rows.map((r) => ({
                ...r,
                shortUrl: this.shortUrl(r.code),
                status: statusOf(r, now),
            })),
        };
    }

    /** null if there is no link with this code. */
    async link(code: string, range: DayRange, includeBots: boolean) {
        const [link] = await this.db
            .select({
                id: urls.id, code: urls.code, longUrl: urls.longUrl,
                createdAt: urls.createdAt, expiresAt: urls.expiresAt, disabledAt: urls.disabledAt,
            })
            .from(urls)
            .where(eq(urls.code, code))
            .limit(1);
        if (!link) return null;
        const { id: urlId, ...details } = link; // the internal id stays out of the response

        const ofLink = eq(clicks.urlId, urlId);
        const inRange = and(ofLink, this.clickFilter(range, includeBots));
        const [allTime, ranged, perDay, referrers, browsers, os, devices] = await Promise.all([
            this.db.select({ clicks: countAll }).from(clicks)
                .where(and(ofLink, includeBots ? undefined : eq(clicks.isBot, false))),
            this.db
                .select({
                    clicks: sql<number>`count(*) filter (where ${includeBots ? sql`true` : sql`not ${clicks.isBot}`})::int`,
                    botClicks: sql<number>`count(*) filter (where ${clicks.isBot})::int`,
                })
                .from(clicks)
                .where(and(ofLink, this.clickFilter(range, true))),
            this.clicksPerDay(range, inRange),
            this.breakdown(clicks.referrerHost, inRange),
            this.breakdown(clicks.browser, inRange),
            this.breakdown(clicks.os, inRange),
            this.breakdown(clicks.device, inRange),
        ]);

        return {
            ...details,
            shortUrl: this.shortUrl(link.code),
            status: statusOf(link),
            range: { from: range.fromDay, to: range.toDay },
            includeBots,
            totals: { allTimeClicks: allTime[0].clicks, ...ranged[0] },
            clicksPerDay: perDay,
            referrers,
            browsers,
            os,
            devices,
        };
    }

    private clickFilter(range: DayRange, includeBots: boolean): SQL | undefined {
        return and(
            gte(clicks.clickedAt, range.start),
            lt(clicks.clickedAt, range.endExclusive),
            includeBots ? undefined : eq(clicks.isBot, false),
        );
    }

    /** One point per day in the range, including days without clicks. */
    private async clicksPerDay(range: DayRange, where: SQL | undefined): Promise<DayPoint[]> {
        const day = sql<string>`to_char(${clicks.clickedAt} at time zone 'UTC', 'YYYY-MM-DD')`;
        const rows = await this.db
            .select({
                day,
                clicks: countAll,
                uniqueVisitors: sql<number>`count(distinct ${clicks.visitorHash})::int`,
            })
            .from(clicks)
            .where(where)
            .groupBy(day);
        const byDay = new Map(rows.map((r) => [r.day, r]));
        return daysOf(range).map((d) => ({
            day: d,
            clicks: byDay.get(d)?.clicks ?? 0,
            uniqueVisitors: byDay.get(d)?.uniqueVisitors ?? 0,
        }));
    }

    private async breakdown(column: PgColumn, where: SQL | undefined): Promise<CountByValue[]> {
        return this.db
            .select({ value: sql<string | null>`${column}`, clicks: countAll })
            .from(clicks)
            .where(where)
            .groupBy(column)
            .orderBy(desc(countAll), asc(column))
            .limit(BREAKDOWN_LIMIT);
    }

    private shortUrl(code: string) {
        return `${ENV_VAR.BASE_URL}/${code}`;
    }
}
