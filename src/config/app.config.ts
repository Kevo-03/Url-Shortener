import * as dotenv from 'dotenv';

// Load `.env.<NODE_ENV>` first, then `.env` as a fallback (dotenv never overrides
// variables that are already set). Mirrors the ConfigModule setup in AppModule.
dotenv.config({ path: [`.env.${process.env.NODE_ENV || 'development'}`, '.env'], quiet: true });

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
    CLEANUP_INTERVAL_MS: toNumber(process.env.CLEANUP_INTERVAL_MS, 60 * 60 * 1000), // 0 disables
    BASIC_AUTH_USER: process.env.BASIC_AUTH_USER,
    BASIC_AUTH_PASS: process.env.BASIC_AUTH_PASS,
    BASIC_AUTH: process.env.BASIC_AUTH,
}
