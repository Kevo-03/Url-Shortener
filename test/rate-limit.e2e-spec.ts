jest.mock('ioredis', () => require('ioredis-mock'));

// Small limits for this suite. Set before AppModule is loaded (dynamic import
// below), because the config is read once at import time.
process.env.RATE_LIMIT_SHORTEN = '3';
process.env.RATE_LIMIT_LOOKUP = '2';
process.env.RATE_LIMIT_MISSES = '3';
process.env.RATE_LIMIT_DEFAULT = '1000';

import { Test } from '@nestjs/testing';
import { INestApplication, VersioningType } from '@nestjs/common';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';
import { Redis } from 'ioredis';
import * as request from 'supertest';
import * as tk from 'timekeeper';

const WINDOW_MS = 60_000;

describe('Rate limiting', () => {
    let app: INestApplication;
    let redis: Redis;
    let clock = Date.now();

    /** Jumps past every window/block used by earlier tests, so each test starts fresh. */
    const freshWindow = () => {
        clock += 3 * WINDOW_MS;
        tk.travel(new Date(clock));
    };
    const http = () => request(app.getHttpServer());
    const shorten = (url = 'https://example.com/rate-limit') => http().post('/v1/shorten').send({ url });

    beforeAll(async () => {
        const { AppModule } = await import('../src/app.module');
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = module.createNestApplication();
        app.enableVersioning({ type: VersioningType.URI });
        await app.init();
        redis = app.get<Redis>(getRedisConnectionToken());
    });

    beforeEach(() => freshWindow());
    afterEach(() => jest.restoreAllMocks());
    afterAll(async () => {
        tk.reset();
        await app?.close();
    });

    it('allows RATE_LIMIT_SHORTEN creations per window, then responds 429 with Retry-After', async () => {
        for (let i = 0; i < 3; i++) {
            const res = await shorten().expect(201);
            expect(res.headers['x-ratelimit-limit']).toBe('3');
        }
        const res = await shorten().expect(429);
        const retryAfter = Number(res.headers['retry-after']);
        expect(retryAfter).toBeGreaterThan(0);
        expect(retryAfter).toBeLessThanOrEqual(60);
    });

    it('lets the client through again once the block ends', async () => {
        for (let i = 0; i < 3; i++) await shorten().expect(201);
        await shorten().expect(429);

        clock += WINDOW_MS + 1000;
        tk.travel(new Date(clock));

        await shorten().expect(201);
    });

    it('applies the lookup limit separately from the shorten limit', async () => {
        await shorten().expect(201);
        for (let i = 0; i < 2; i++) await http().get('/v1/lookup').query({ url: 'https://example.com/rate-limit' }).expect(200);
        await http().get('/v1/lookup').query({ url: 'https://example.com/rate-limit' }).expect(429);
        await shorten().expect(201);
    });

    it('after too many unknown codes, blocks every short link for that client until the block ends', async () => {
        const { body } = await shorten('https://example.com/rate-limit/miss').expect(201);

        for (let i = 0; i < 3; i++) await http().get(`/unknown${i}`).expect(404);
        await http().get('/unknown3').expect(429);

        // A valid code is blocked too, so a guesser can't tell hits from misses.
        const blocked = await http().get(`/${body.shortCode}`).redirects(0).expect(429);
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

        clock += WINDOW_MS + 1000;
        tk.travel(new Date(clock));

        await http().get(`/${body.shortCode}`).redirects(0).expect(302);
    });

    it('does not count successful redirects or non-code paths as misses', async () => {
        const { body } = await shorten('https://example.com/rate-limit/hits').expect(201);

        for (let i = 0; i < 10; i++) await http().get(`/${body.shortCode}`).redirects(0).expect(302);
        for (let i = 0; i < 10; i++) await http().get('/favicon.ico').expect(404);

        await http().get('/unknownA').expect(404);
    });

    it('keeps limiting per instance when Redis is down', async () => {
        jest.spyOn(redis, 'multi').mockImplementation(() => { throw new Error('connection lost'); });
        jest.spyOn(redis, 'pttl').mockRejectedValue(new Error('connection lost'));

        for (let i = 0; i < 3; i++) await shorten().expect(201);
        await shorten().expect(429);
    });
});
