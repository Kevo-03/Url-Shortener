jest.mock('ioredis', () => require('ioredis-mock'));

process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'correct horse';
process.env.ADMIN_AUTH_MAX_FAILURES = '3';

import { Test } from '@nestjs/testing';
import { INestApplication, VersioningType } from '@nestjs/common';
import * as request from 'supertest';
import * as tk from 'timekeeper';
import type { ClickRecorder } from '../src/analytics/click-recorder.service';

const CHROME =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const BOT = 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)';

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const AUTH = basic('admin', 'correct horse');

// Clicks are seeded into dates far in the future that no other test touches, and
// every assertion is scoped to those dates: other test files share the database
// and write clicks in parallel.
describe('Admin API', () => {
    let app: INestApplication;
    let recorder: ClickRecorder;
    let envVar: typeof import('../src/config/app.config').ENV_VAR;
    let run = 0;

    const http = () => request(app.getHttpServer());
    const admin = (path: string) => http().get(path).set('Authorization', AUTH);

    const newLink = async (url: string, ttl?: number) => {
        const res = await http().post('/v1/shorten').send(ttl ? { url, ttl } : { url }).expect(201);
        return res.body.shortCode as string;
    };

    const seed = async (code: string, at: string, opts: { ip?: string; ua?: string; referer?: string; times?: number } = {}) => {
        for (let i = 0; i < (opts.times ?? 1); i++) {
            recorder.record({
                code,
                clickedAt: new Date(at),
                ip: opts.ip ?? '203.0.113.1',
                userAgent: opts.ua ?? CHROME,
                referer: opts.referer,
            });
        }
    };

    beforeAll(async () => {
        const { AppModule } = await import('../src/app.module');
        const { ClickRecorder } = await import('../src/analytics/click-recorder.service');
        envVar = (await import('../src/config/app.config')).ENV_VAR;
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = module.createNestApplication();
        app.enableVersioning({ type: VersioningType.URI });
        await app.init();
        recorder = app.get(ClickRecorder);
    });

    beforeEach(() => run++);
    afterEach(() => tk.reset());
    afterAll(async () => {
        await app?.close();
    });

    describe('auth', () => {
        it('asks for credentials (401 + WWW-Authenticate) when none are sent', async () => {
            const res = await http().get('/admin/api/overview').expect(401);
            expect(res.headers['www-authenticate']).toMatch(/^Basic realm="ShortURL Admin"/);
        });

        it('rejects a wrong password and accepts the right one', async () => {
            await http().get('/admin/api/overview').set('Authorization', basic('admin', 'nope')).expect(401);
            await admin('/admin/api/overview').expect(200);
        });

        it('pretends the admin area does not exist when ADMIN_PASSWORD is unset', async () => {
            const saved = envVar.ADMIN_PASSWORD;
            envVar.ADMIN_PASSWORD = undefined;
            try {
                await admin('/admin/api/overview').expect(404);
            } finally {
                envVar.ADMIN_PASSWORD = saved;
            }
        });
    });

    describe('overview', () => {
        it('summarises clicks in the range, excluding bots by default', async () => {
            const a = await newLink('https://example.com/admin/overview-a');
            const b = await newLink('https://example.com/admin/overview-b');
            seed(a, '2031-03-01T09:00:00Z', { times: 2 });                                // same visitor twice
            seed(a, '2031-03-01T10:00:00Z', { ip: '203.0.113.2', ua: SAFARI });           // second visitor
            seed(b, '2031-03-01T11:00:00Z');                                              // first visitor again
            seed(a, '2031-03-02T12:00:00Z', { ua: BOT });                                 // bot
            seed(a, '2031-03-03T08:00:00Z', { referer: 'https://t.co/xyz' });
            seed(a, '2031-03-04T08:00:00Z');                                              // outside the range
            await recorder.flush();

            const { body } = await admin('/admin/api/overview?from=2031-03-01&to=2031-03-03').expect(200);

            expect(body.range).toEqual({ from: '2031-03-01', to: '2031-03-03' });
            expect(body.totals).toMatchObject({ clicks: 5, botClicks: 1 });
            expect(body.totals.links).toBeGreaterThanOrEqual(2);
            expect(body.clicksPerDay).toEqual([
                { day: '2031-03-01', clicks: 4, uniqueVisitors: 2 },
                { day: '2031-03-02', clicks: 0, uniqueVisitors: 0 },
                { day: '2031-03-03', clicks: 1, uniqueVisitors: 1 },
            ]);
            expect(body.topLinks.map((l: any) => [l.code, l.clicks])).toEqual([[a, 4], [b, 1]]);
            expect(body.topLinks[0].shortUrl).toMatch(new RegExp(`/${a}$`));
            expect(body.referrers).toEqual([{ value: null, clicks: 4 }, { value: 't.co', clicks: 1 }]);
            expect(body.browsers).toEqual([{ value: 'Chrome', clicks: 4 }, { value: 'Safari', clicks: 1 }]);
            expect(body.devices).toEqual([{ value: 'mobile', clicks: 4 }, { value: 'desktop', clicks: 1 }]);
        });

        it('includes bot clicks with bots=true', async () => {
            const a = await newLink('https://example.com/admin/overview-bots');
            seed(a, '2031-05-01T09:00:00Z');
            seed(a, '2031-05-01T10:00:00Z', { ua: BOT, times: 2 });
            await recorder.flush();

            const without = await admin('/admin/api/overview?from=2031-05-01&to=2031-05-01').expect(200);
            const withBots = await admin('/admin/api/overview?from=2031-05-01&to=2031-05-01&bots=true').expect(200);

            expect(without.body.totals).toMatchObject({ clicks: 1, botClicks: 2 });
            expect(withBots.body.totals).toMatchObject({ clicks: 3, botClicks: 2 });
            expect(withBots.body.clicksPerDay[0].clicks).toBe(3);
        });

        it('defaults to the last 30 days and validates parameters', async () => {
            const { body } = await admin('/admin/api/overview').expect(200);
            expect(body.clicksPerDay).toHaveLength(30);
            expect(body.range.to).toBe(new Date().toISOString().slice(0, 10));

            await admin('/admin/api/overview?from=2031-13-01').expect(400);
            await admin('/admin/api/overview?from=2031-03-05&to=2031-03-01').expect(400);
            await admin('/admin/api/overview?bots=maybe').expect(400);
        });
    });

    describe('links', () => {
        it('searches, sorts by clicks and paginates', async () => {
            const tag = `admin-list-${Date.now()}`;
            const l1 = await newLink(`https://example.com/${tag}/one`);
            const l2 = await newLink(`https://example.com/${tag}/two`);
            const l3 = await newLink(`https://example.com/${tag}/three`);
            seed(l1, '2031-06-01T09:00:00Z', { times: 2 });
            seed(l3, '2031-06-01T09:00:00Z', { times: 5 });
            seed(l3, '2031-06-01T09:00:00Z', { ua: BOT, times: 3 });
            await recorder.flush();

            const { body } = await admin(`/admin/api/links?q=${tag}&sort=clicks`).expect(200);
            expect(body.total).toBe(3);
            expect(body.links.map((l: any) => [l.code, l.clicks])).toEqual([[l3, 5], [l1, 2], [l2, 0]]);
            expect(body.links[0]).toMatchObject({ status: 'active', longUrl: `https://example.com/${tag}/three` });
            expect(new Date(body.links[0].lastClickAt).toISOString()).toBe('2031-06-01T09:00:00.000Z');
            expect(body.links[2].lastClickAt).toBeNull();

            const withBots = await admin(`/admin/api/links?q=${tag}&sort=clicks&bots=true`).expect(200);
            expect(withBots.body.links[0].clicks).toBe(8);

            const page2 = await admin(`/admin/api/links?q=${tag}&sort=clicks&pageSize=2&page=2`).expect(200);
            expect(page2.body.links.map((l: any) => l.code)).toEqual([l2]);

            const byCode = await admin(`/admin/api/links?q=${l2}`).expect(200);
            expect(byCode.body.links.map((l: any) => l.code)).toEqual([l2]);
        });

        it('filters by status', async () => {
            const tag = `admin-status-${Date.now()}`;
            const now = new Date();
            tk.travel(now);
            const expired = await newLink(`https://example.com/${tag}/expired`, 1);
            const active = await newLink(`https://example.com/${tag}/active`);
            tk.travel(new Date(now.getTime() + 5000));

            const exp = await admin(`/admin/api/links?q=${tag}&status=expired`).expect(200);
            expect(exp.body.links.map((l: any) => [l.code, l.status])).toEqual([[expired, 'expired']]);
            const act = await admin(`/admin/api/links?q=${tag}&status=active`).expect(200);
            expect(act.body.links.map((l: any) => l.code)).toEqual([active]);
        });

        it('treats LIKE wildcards in the search as plain text', async () => {
            const { body } = await admin('/admin/api/links?q=%25').expect(200); // q = "%"
            expect(body.total).toBe(0);
        });

        it('validates parameters', async () => {
            await admin('/admin/api/links?pageSize=1000').expect(400);
            await admin('/admin/api/links?sort=bogus').expect(400);
            await admin('/admin/api/links?status=deleted').expect(400);
        });
    });

    describe('link detail', () => {
        it('returns the link with its stats for the range', async () => {
            const code = await newLink('https://example.com/admin/detail');
            seed(code, '2031-07-01T09:00:00Z', { referer: 'https://www.reddit.com/r/x', times: 2 });
            seed(code, '2031-07-02T09:00:00Z', { ua: SAFARI, ip: '203.0.113.9' });
            seed(code, '2031-07-02T10:00:00Z', { ua: BOT });
            seed(code, '2031-08-01T09:00:00Z');                       // outside the range
            await recorder.flush();

            const { body } = await admin(`/admin/api/links/${code}?from=2031-07-01&to=2031-07-02`).expect(200);
            expect(body).toMatchObject({
                code,
                longUrl: 'https://example.com/admin/detail',
                status: 'active',
                totals: { allTimeClicks: 4, clicks: 3, botClicks: 1 },
            });
            expect(body.id).toBeUndefined();
            expect(body.clicksPerDay).toEqual([
                { day: '2031-07-01', clicks: 2, uniqueVisitors: 1 },
                { day: '2031-07-02', clicks: 1, uniqueVisitors: 1 },
            ]);
            expect(body.referrers).toEqual([{ value: 'reddit.com', clicks: 2 }, { value: null, clicks: 1 }]);
            expect(body.os).toEqual([{ value: 'Android', clicks: 2 }, { value: 'Mac OS', clicks: 1 }]);
        });

        it('answers 404 for an unknown code', async () => {
            await admin('/admin/api/links/nope000').expect(404);
        });
    });

    // Last: it leaves this client blocked, then moves time past the block.
    it('blocks a client after too many failed logins, even with the right password', async () => {
        // Start past the failure window, so earlier tests' wrong passwords don't count.
        const start = Date.now() + 16 * 60 * 1000;
        tk.travel(new Date(start));

        // Max 3 failures: attempts 1-4 get 401 and the 4th starts the block.
        const wrong = basic('admin', 'guess');
        for (let i = 0; i < 4; i++) await http().get('/admin/api/overview').set('Authorization', wrong).expect(401);

        const blocked = await admin('/admin/api/overview').expect(429);
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(14 * 60);

        tk.travel(new Date(start + 16 * 60 * 1000));
        await admin('/admin/api/overview').expect(200);
    });
});
