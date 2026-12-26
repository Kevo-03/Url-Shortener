import * as dotenv from 'dotenv';

// Load `.env.<NODE_ENV>` first, then `.env` as a fallback (dotenv never overrides
// variables that are already set). Mirrors the ConfigModule setup in AppModule.
dotenv.config({ path: [`.env.${process.env.NODE_ENV || 'development'}`, '.env'], quiet: true });

/** Express `trust proxy`: false (default), true, a hop count, or an address/subnet list. */
function toTrustProxy(val: string | undefined): boolean | number | string {
    if (val === undefined || val.trim() === '' || val === 'false') return false;
    if (val === 'true') return true;
    const n = Number(val);
    return Number.isInteger(n) ? n : val;
}

function toNumber(val: string | undefined, fallback: number): number {
    if (val === undefined || val.trim() === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
}

export const ENV_VAR = {
    PORT: toNumber(process.env.PORT, 3000),
    VERSION: process.env.npm_package_version,

    // ───────── Postgres (primary store) ─────────
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_LOGGING: process.env.DATABASE_LOGGING === 'true',
    DATABASE_MIGRATE_ON_START: process.env.DATABASE_MIGRATE_ON_START !== 'false', // apply pending migrations at boot

    // ───────── Redis (cache only) ─────────
    REDIS_URI: process.env.REDIS_URI,
    CACHE_TTL: toNumber(process.env.CACHE_TTL, 60 * 60 * 24),          // max seconds a mapping stays cached
    CACHE_MISS_TTL: toNumber(process.env.CACHE_MISS_TTL, 60),          // seconds an unknown code is remembered as 404

    // ───────── App settings ─────────
    DEFAULT_TTL: toNumber(process.env.DEFAULT_TTL, 60 * 60 * 24 * 30),  // 30 days
    BASE_URL: process.env.SHORTENER_PROXY_BASE_URL,
    CODE_LEN: toNumber(process.env.CODE_LEN, 7),
    MAX_ATTEMPTS: toNumber(process.env.MAX_ATTEMPTS, 3),

    // ───────── Rate limiting (per client IP, per window) ─────────
    RATE_LIMIT_ENABLED: process.env.RATE_LIMIT_ENABLED !== 'false',
    RATE_LIMIT_WINDOW_MS: toNumber(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000),
    RATE_LIMIT_DEFAULT: toNumber(process.env.RATE_LIMIT_DEFAULT, 300),  // any route, incl. redirects
    RATE_LIMIT_SHORTEN: toNumber(process.env.RATE_LIMIT_SHORTEN, 10),   // POST /v1/shorten
    RATE_LIMIT_LOOKUP: toNumber(process.env.RATE_LIMIT_LOOKUP, 30),     // GET /v1/lookup
    RATE_LIMIT_MISSES: toNumber(process.env.RATE_LIMIT_MISSES, 20),     // unknown short codes
    // Set when running behind a reverse proxy/load balancer, e.g. 1 for one hop.
    // Wrong values let clients spoof their IP via X-Forwarded-For.
    TRUST_PROXY: toTrustProxy(process.env.TRUST_PROXY),

    // ───────── Analytics (click recording) ─────────
    ANALYTICS_ENABLED: process.env.ANALYTICS_ENABLED !== 'false',
    ANALYTICS_SECRET: process.env.ANALYTICS_SECRET,                                  // keys the visitor hash
    ANALYTICS_FLUSH_INTERVAL_MS: toNumber(process.env.ANALYTICS_FLUSH_INTERVAL_MS, 5000),
    ANALYTICS_BATCH_SIZE: toNumber(process.env.ANALYTICS_BATCH_SIZE, 500),
    ANALYTICS_MAX_BUFFER: toNumber(process.env.ANALYTICS_MAX_BUFFER, 10_000),

    // ───────── Admin (HTTP Basic auth) ─────────
    ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,                                       // unset → admin disabled
    ADMIN_AUTH_MAX_FAILURES: toNumber(process.env.ADMIN_AUTH_MAX_FAILURES, 10),       // per 15 min, then blocked
}
