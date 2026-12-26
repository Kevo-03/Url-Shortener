import { Controller, Get, Post, Body, Param, Query, NotFoundException, BadRequestException, Logger, Req, Res, Version } from '@nestjs/common';
import { Throttle, ThrottlerException } from '@nestjs/throttler';
import { isWellFormedCode, UrlsService } from '../../url-shortener.service';
import { Request, Response } from 'express';
import { MissLimiter } from '../../../rate-limit/miss-limiter.service';
import { clientId } from '../../../rate-limit/client-ip';
import { ClickRecorder } from '../../../analytics/click-recorder.service';
import { CreateUrlDto } from '../../dto/create-url.dto';
import { ENV_VAR } from '../../../config/app.config';
import * as fs from 'fs';
import * as path from 'path';

const BASE_URL = ENV_VAR.BASE_URL;

@Controller()
export class UrlsControllerV1 {
    private readonly logger = new Logger(UrlsControllerV1.name);

    private readonly indexHtml: string;
    private readonly notFoundHtml: string;

    constructor(
        private urlsService: UrlsService,
        private missLimiter: MissLimiter,
        private clickRecorder: ClickRecorder,
    ) {
        const templateDir = path.join(process.cwd(), 'templates');

        this.indexHtml = fs.readFileSync(path.join(templateDir, 'index.html'), 'utf-8');
        this.notFoundHtml = fs.readFileSync(path.join(templateDir, '404.html'), 'utf-8');
    }

    // 1. New Endpoint: Serves the HTML Form at the root URL (localhost:3000/)
    @Get()
    async index(@Res() res: Response) {
        // Send the pre-loaded HTML
        return res.send(this.indexHtml);
    }
    @Get(':code')
    async redirect(@Param('code') code: string, @Req() req: Request, @Res() res: Response) {
        const client = clientId(req);
        // Blocked for guessing codes? Reject every short link, valid ones included.
        const block = await this.missLimiter.getBlock(client);
        if (block.active) this.tooManyRequests(res, block.retryAfterSeconds);

        const longUrl = await this.urlsService.resolve(code);
        if (!longUrl) {
            // Only code-shaped misses count, so e.g. a browser's /favicon.ico request doesn't.
            if (isWellFormedCode(code)) {
                const miss = await this.missLimiter.recordMiss(client);
                if (miss.overLimit) this.tooManyRequests(res, miss.retryAfterSeconds);
            }
            return res.status(404).send(this.notFoundHtml);
        }
        // 302 + no-store: browsers and proxies must not cache the redirect, so every
        // click reaches the server. Expiry and takedowns then apply immediately.
        res.set('Cache-Control', 'no-store');
        res.redirect(302, longUrl);

        // After the response is sent: only buffers in memory, never waits on the DB.
        // Must never throw: the response is already out, analytics can't affect it.
        try {
            this.clickRecorder.record({
                code,
                clickedAt: new Date(),
                ip: client,
                userAgent: req.get('user-agent'),
                referer: req.get('referer'),
            });
        } catch (err) {
            this.logger.error(`Recording click for ${code} failed: ${(err as Error)?.message ?? err}`);
        }
    }

    @Version('1')
    @Get('lookup')
    @Throttle({ default: { limit: ENV_VAR.RATE_LIMIT_LOOKUP, ttl: ENV_VAR.RATE_LIMIT_WINDOW_MS } })
    async lookup(@Query('url') url: string) {
        if (!url) throw new BadRequestException('url query param required');

        const hit = await this.urlsService.findExisting(url);
        if (!hit) throw new NotFoundException('No short URL for that address');

        return hit;
    }

    @Version('1')
    @Post('shorten')
    @Throttle({ default: { limit: ENV_VAR.RATE_LIMIT_SHORTEN, ttl: ENV_VAR.RATE_LIMIT_WINDOW_MS } })
    async shorten(@Body() body: CreateUrlDto) {
        const { code, ttl } = await this.urlsService.shorten(body.url, body.ttl);
        return { shortUrl: `${BASE_URL}/${code}`, shortCode: code, ttl };
    }

    /** Same response as the global ThrottlerGuard: 429 with a Retry-After header. */
    private tooManyRequests(res: Response, retryAfterSeconds: number): never {
        res.set('Retry-After', String(retryAfterSeconds));
        throw new ThrottlerException();
    }
}
