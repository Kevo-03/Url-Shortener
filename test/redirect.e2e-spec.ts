jest.mock('ioredis', () => require('ioredis-mock'));

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, VersioningType } from '@nestjs/common';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';
import { Redis } from 'ioredis';
import { eq } from 'drizzle-orm';
import { Database, DRIZZLE } from '../src/database/database.module';
import { urls } from '../src/database/schema';
import * as request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

const LONG_URL = 'https://example.com/very/long/path';

describe('Redirection System', () => {
    let app: INestApplication<App>;
    let redis: Redis;
    let shortCode: string;

    beforeAll(async () => {
        const moduleFixture: TestingModule = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        app = moduleFixture.createNestApplication();
        app.enableVersioning({ type: VersioningType.URI });
        await app.init();
        redis = app.get<Redis>(getRedisConnectionToken());
    });

    beforeEach(async () => {
        const res = await request(app.getHttpServer())
            .post('/v1/shorten')
            .send({ url: LONG_URL })
            .expect(201)
        shortCode = res.body.shortCode;
    });

    afterEach(() => jest.restoreAllMocks());
    afterAll(async () => {
        await app?.close();
    });

    it('should redirects to the original Url mapped to the short Url', async () => {
        const res = await request(app.getHttpServer())
            .get(`/${shortCode}`)
            .redirects(0)
            .expect(302)

        expect(res.headers.location).toBe(LONG_URL);
    });

    it('marks redirects as non-cacheable so every click reaches the server', async () => {
        const res = await request(app.getHttpServer()).get(`/${shortCode}`).redirects(0).expect(302);
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('should return 404 for non-existing short Url', async () => {
        return request(app.getHttpServer())
            .get('/abcdser')
            .expect(404)
    });

    it('persists the mapping in Postgres', async () => {
        const rows = await app.get<Database>(DRIZZLE)
            .select({ longUrl: urls.longUrl })
            .from(urls)
            .where(eq(urls.code, shortCode));
        expect(rows).toEqual([{ longUrl: LONG_URL }]);
    });

    it('serves from Postgres on a cache miss and repopulates the cache', async () => {
        await redis.flushall();

        const res = await request(app.getHttpServer()).get(`/${shortCode}`).redirects(0).expect(302);
        expect(res.headers.location).toBe(LONG_URL);

        expect(await redis.get(`url:${shortCode}`)).toBe(LONG_URL);
        const ttl = await redis.ttl(`url:${shortCode}`);
        expect(ttl).toBeGreaterThan(0);
    });

    it('still redirects when Redis is unavailable', async () => {
        jest.spyOn(redis, 'get').mockRejectedValue(new Error('connection lost'));
        jest.spyOn(redis, 'set').mockRejectedValue(new Error('connection lost'));

        const res = await request(app.getHttpServer()).get(`/${shortCode}`).redirects(0).expect(302);
        expect(res.headers.location).toBe(LONG_URL);
    });

    it('caches unknown codes as misses', async () => {
        await request(app.getHttpServer()).get('/zzzzzzz').expect(404);
        expect(await redis.get('url:zzzzzzz')).toBe('');
    });
});
