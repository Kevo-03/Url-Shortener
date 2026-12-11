jest.mock('ioredis', () => require('ioredis-mock'));

// Small batch/buffer sizes so the size trigger and the cap are easy to reach.
// Set before AppModule is loaded (dynamic import below): config is read at import time.
process.env.ANALYTICS_BATCH_SIZE = '10';
process.env.ANALYTICS_MAX_BUFFER = '25';
process.env.ANALYTICS_FLUSH_INTERVAL_MS = '600000'; // tests call flush() themselves

import { Test } from '@nestjs/testing';
import { INestApplication, VersioningType } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import * as request from 'supertest';
import * as tk from 'timekeeper';
import type { Database } from '../src/database/database.module';
import type { ClickRecorder } from '../src/analytics/click-recorder.service';

const ANDROID_CHROME =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const MAC_SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const SLACKBOT = 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)';

describe('Click analytics', () => {
    let app: INestApplication;
    let db: Database;
    let recorder: ClickRecorder;
    let schema: typeof import('../src/database/schema');
    let enrichment: typeof import('../src/analytics/click-enrichment');

    const createApp = async () => {
        const { AppModule } = await import('../src/app.module');
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        const instance = module.createNestApplication();
        instance.enableVersioning({ type: VersioningType.URI });
        await instance.init();
        return instance;
    };

    const http = () => request(app.getHttpServer());

    const newLink = async (url = 'https://example.com/analytics') => {
        const res = await http().post('/v1/shorten').send({ url }).expect(201);
        return res.body.shortCode as string;
    };

    const click = (code: string, userAgent = ANDROID_CHROME, referer?: string) => {
        const req = http().get(`/${code}`).redirects(0).set('User-Agent', userAgent);
        if (referer) req.set('Referer', referer);
        return req.expect(302);
    };

    const clicksFor = (code: string) =>
        db.select({ click: schema.clicks })
            .from(schema.clicks)
            .innerJoin(schema.urls, eq(schema.clicks.urlId, schema.urls.id))
            .where(eq(schema.urls.code, code))
            .then((rows) => rows.map((r) => r.click));

    const totalClicks = async () =>
        (await db.select({ n: sql<number>`count(*)::int` }).from(schema.clicks))[0].n;

    beforeAll(async () => {
        schema = await import('../src/database/schema');
        enrichment = await import('../src/analytics/click-enrichment');
        const { DRIZZLE } = await import('../src/database/database.module');
        const { ClickRecorder } = await import('../src/analytics/click-recorder.service');

        app = await createApp();
        db = app.get<Database>(DRIZZLE);
        recorder = app.get(ClickRecorder);
    });

    beforeEach(() => recorder.flush());
    afterEach(() => {
        jest.restoreAllMocks();
        tk.reset();
    });
    afterAll(async () => {
        await app?.close();
    });

    it('records a redirect with parsed browser, OS, device and referrer host', async () => {
        const code = await newLink();
        await click(code, ANDROID_CHROME, 'https://www.twitter.com/someone/status/1?utm=x');
        expect(recorder.pending).toBe(1);

        await recorder.flush();

        const rows = await clicksFor(code);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            referrerHost: 'twitter.com',
            browser: 'Chrome',
            os: 'Android',
            device: 'mobile',
            isBot: false,
            country: null,
        });
        expect(rows[0].visitorHash).toMatch(/^[0-9a-f]{32}$/);
        expect(Date.now() - rows[0].clickedAt.getTime()).toBeLessThan(10_000);
    });

    it('flags link-preview bots', async () => {
        const code = await newLink();
        await click(code, SLACKBOT);
        await recorder.flush();

        const [row] = await clicksFor(code);
        expect(row.isBot).toBe(true);
    });

    it('gives the same visitor the same hash within a day, and a new one the next day', async () => {
        const day1 = new Date('2026-12-11T10:00:00Z');
        tk.travel(day1);
        const code = await newLink();
        await click(code);
        await click(code);
        await click(code, MAC_SAFARI); // different browser → different visitor

        tk.travel(new Date(day1.getTime() + 24 * 60 * 60 * 1000));
        await click(code);
        await recorder.flush();

        const hashes = (await clicksFor(code))
            .sort((a, b) => a.clickedAt.getTime() - b.clickedAt.getTime())
            .map((r) => r.visitorHash);
        expect(hashes[0]).toBe(hashes[1]);
        expect(hashes[2]).not.toBe(hashes[0]);
        expect(hashes[3]).not.toBe(hashes[0]);
    });

    it('does not record 404s', async () => {
        const before = await totalClicks();
        await http().get('/doesNotExist').expect(404);
        await recorder.flush();
        expect(await totalClicks()).toBe(before);
    });

    it('flushes on its own once ANALYTICS_BATCH_SIZE clicks are waiting', async () => {
        const code = await newLink();
        for (let i = 0; i < 9; i++) await click(code);
        expect(recorder.pending).toBe(9);

        await click(code); // 10th click triggers the flush
        expect(recorder.pending).toBe(0);

        await recorder.flush(); // wait for the in-flight insert
        expect(await clicksFor(code)).toHaveLength(10);
    });

    it('keeps a batch whose insert failed and writes it on the next flush', async () => {
        const code = await newLink();
        await click(code);
        await click(code);

        jest.spyOn(db, 'insert').mockImplementationOnce(() => {
            throw new Error('connection lost');
        });
        await recorder.flush();
        expect(recorder.pending).toBe(2);
        expect(await clicksFor(code)).toHaveLength(0);

        await recorder.flush();
        expect(recorder.pending).toBe(0);
        expect(await clicksFor(code)).toHaveLength(2);
    });

    it('caps the buffer while the database is unavailable and counts dropped clicks', async () => {
        const code = await newLink();
        const insert = jest.spyOn(db, 'insert').mockImplementation(() => {
            throw new Error('connection lost');
        });
        const droppedBefore = recorder.dropped;

        for (let i = 0; i < 30; i++) {
            recorder.record({ code, clickedAt: new Date(), ip: '203.0.113.7', userAgent: ANDROID_CHROME });
        }
        await recorder.flush();

        expect(recorder.pending).toBe(25);
        expect(recorder.dropped - droppedBefore).toBe(5);

        insert.mockRestore();
        await recorder.flush();
        expect(await clicksFor(code)).toHaveLength(25);
    });

    it('writes buffered clicks when the app shuts down', async () => {
        const code = await newLink();
        const other = await createApp();
        await request(other.getHttpServer()).get(`/${code}`).redirects(0).set('User-Agent', MAC_SAFARI).expect(302);

        await other.close(); // shutdown hook flushes

        const rows = await clicksFor(code);
        expect(rows).toHaveLength(1);
        expect(rows[0].browser).toBe('Safari');
    });

    describe('enrichment', () => {
        it('treats an empty User-Agent as a bot and a desktop browser as desktop', () => {
            expect(enrichment.parseUserAgent(undefined).isBot).toBe(true);
            expect(enrichment.parseUserAgent('').isBot).toBe(true);
            expect(enrichment.parseUserAgent(MAC_SAFARI)).toEqual({
                browser: 'Safari', os: 'Mac OS', device: 'desktop', isBot: false,
            });
        });

        it('keeps only the referrer host', () => {
            expect(enrichment.referrerHost('https://www.Google.com/search?q=secret')).toBe('google.com');
            expect(enrichment.referrerHost('android-app://com.slack/')).toBe('com.slack');
            expect(enrichment.referrerHost('not a url')).toBeNull();
            expect(enrichment.referrerHost(undefined)).toBeNull();
        });
    });
});
