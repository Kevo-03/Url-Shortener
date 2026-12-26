import {
    CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, UnauthorizedException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'crypto';
import { Request, Response } from 'express';
import { ENV_VAR } from '../config/app.config';
import { RateLimitStore } from '../rate-limit/rate-limit.store';
import { clientId } from '../rate-limit/client-ip';

const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/**
 * Required on admin requests that change data. Browsers attach Basic auth
 * credentials to cross-site requests too, so without this a malicious page
 * could submit "disable link X" from the admin's browser (CSRF). HTML forms
 * can't set custom headers, and a cross-origin fetch with one is blocked by
 * CORS (the app allows no cross-origin requests).
 */
export const ADMIN_CSRF_HEADER = 'x-requested-with';
export const ADMIN_CSRF_VALUE = 'shorturl-admin';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const THROTTLER_NAME = 'admin-auth';

/** Compares in constant time, so response timing doesn't leak how much of a guess was right. */
function safeEqual(a: string, b: string): boolean {
    const digest = (s: string) => createHash('sha256').update(s).digest();
    return timingSafeEqual(digest(a), digest(b));
}

/**
 * HTTP Basic auth for the admin area (ADMIN_USERNAME / ADMIN_PASSWORD).
 *
 * - No ADMIN_PASSWORD → the admin area answers 404, as if it didn't exist.
 * - Wrong credentials → 401 with WWW-Authenticate, which makes browsers show
 *   their login prompt.
 * - More than ADMIN_AUTH_MAX_FAILURES failures from one client in 15 minutes →
 *   429 for 15 minutes, even with the right password (stops password guessing).
 *
 * Only use over HTTPS: Basic auth sends the password with every request.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate, OnModuleInit {
    private readonly logger = new Logger(AdminAuthGuard.name);

    constructor(private readonly store: RateLimitStore) { }

    onModuleInit() {
        if (!ENV_VAR.ADMIN_PASSWORD) this.logger.warn('ADMIN_PASSWORD is not set; the admin area is disabled');
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const http = context.switchToHttp();
        const req = http.getRequest<Request>();
        const res = http.getResponse<Response>();

        // Read at request time (not import time) so tests can toggle it.
        const password = ENV_VAR.ADMIN_PASSWORD;
        if (!password) throw new NotFoundException();

        const client = clientId(req);
        const limiting = ENV_VAR.RATE_LIMIT_ENABLED;
        if (limiting) {
            const blockedFor = await this.store.blockedFor(client, THROTTLER_NAME);
            if (blockedFor > 0) {
                res.set('Retry-After', String(blockedFor));
                throw new ThrottlerException('Too many failed login attempts');
            }
        }

        const credentials = this.parse(req.headers.authorization);
        // Evaluate both comparisons (no short-circuit) to keep timing uniform.
        const userOk = safeEqual(credentials?.username ?? '', ENV_VAR.ADMIN_USERNAME);
        const passOk = safeEqual(credentials?.password ?? '', password);
        if (credentials && userOk && passOk) {
            if (!SAFE_METHODS.has(req.method) && req.get(ADMIN_CSRF_HEADER) !== ADMIN_CSRF_VALUE) {
                throw new ForbiddenException(`Missing ${ADMIN_CSRF_HEADER}: ${ADMIN_CSRF_VALUE} header`);
            }
            return true;
        }

        if (limiting && credentials) {
            await this.store.increment(
                client, FAILURE_WINDOW_MS, ENV_VAR.ADMIN_AUTH_MAX_FAILURES, FAILURE_WINDOW_MS, THROTTLER_NAME,
            );
        }
        res.set('WWW-Authenticate', 'Basic realm="ShortURL Admin", charset="UTF-8"');
        throw new UnauthorizedException();
    }

    private parse(header: string | undefined): { username: string; password: string } | null {
        if (!header?.startsWith('Basic ')) return null;
        const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
        const sep = decoded.indexOf(':');
        if (sep < 0) return null;
        return { username: decoded.slice(0, sep), password: decoded.slice(sep + 1) };
    }
}
