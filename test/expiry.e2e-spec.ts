jest.mock('ioredis', () => require('ioredis-mock'));

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, VersioningType } from '@nestjs/common';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { AppModule } from '../src/app.module';
import { UrlsRepository } from '../src/url-shortener/repository/url-shortener.repository';
import { Database, DRIZZLE } from '../src/database/database.module';
import { urls } from '../src/database/schema';
import * as request from 'supertest';
import * as tk from 'timekeeper';

// Expiry is decided by the application clock (passed to every query), so
// timekeeper can move time for both Postgres reads and the mocked Redis TTLs.
describe('Expiry', () => {
    let app: INestApplication;

    beforeAll(async () => {
        const module: TestingModule = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        app = module.createNestApplication();
        app.enableVersioning({ type: VersioningType.URI });
        await app.init();
    });

    afterEach(() => tk.reset());
    afterAll(async () => {
        await app?.close();
    });

    const shorten = (url: string, ttl: number) =>
        request(app.getHttpServer()).post('/v1/shorten').send({ url, ttl }).expect(201);

    it('expires after ttl', async () => {
        const now = new Date();
        tk.freeze(now);

        const { body } = await shorten('https://example.com/expiry/1', 2);

        await request(app.getHttpServer()).get(`/${body.shortCode}`).redirects(0).expect(302);

        tk.travel(new Date(now.getTime() + (body.ttl + 1) * 1000));

        await request(app.getHttpServer()).get(`/${body.shortCode}`).expect(404);
    });

    it('expires in Postgres even when the cache is cold', async () => {
        const now = new Date();
        tk.freeze(now);

        const { body } = await shorten('https://example.com/expiry/2', 5);
        await app.get<Redis>(getRedisConnectionToken()).flushall();

        tk.travel(new Date(now.getTime() + 6000));

        await request(app.getHttpServer()).get(`/${body.shortCode}`).expect(404);
    });

    it('lookup ignores expired codes', async () => {
        const now = new Date();
        tk.freeze(now);

        await shorten('https://example.com/expiry/3', 5);
        tk.travel(new Date(now.getTime() + 6000));

        await request(app.getHttpServer())
            .get('/v1/lookup')
            .query({ url: 'https://example.com/expiry/3' })
            .expect(404);
    });

    it('keeps expired links in Postgres and never reuses their code', async () => {
        const now = new Date();
        tk.freeze(now);

        const { body } = await shorten('https://example.com/expiry/4', 5);
        const later = new Date(now.getTime() + 6000);
        tk.travel(later);

        await request(app.getHttpServer()).get(`/${body.shortCode}`).expect(404);

        const rows = await app.get<Database>(DRIZZLE).select().from(urls).where(eq(urls.code, body.shortCode));
        expect(rows).toHaveLength(1);
        expect(rows[0].longUrl).toBe('https://example.com/expiry/4');

        const reused = await app.get(UrlsRepository).insertIfCodeFree(
            body.shortCode, 'https://example.com/someone-else', later, new Date(later.getTime() + 60_000),
        );
        expect(reused).toBe(false);
    });
});
