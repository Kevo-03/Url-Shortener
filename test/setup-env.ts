// Runs before each e2e test file. Default the rate limits high so suites that
// aren't about rate limiting never trip them; rate-limit.e2e-spec.ts sets its own.
process.env.RATE_LIMIT_DEFAULT ??= '10000';
process.env.RATE_LIMIT_SHORTEN ??= '10000';
process.env.RATE_LIMIT_LOOKUP ??= '10000';
process.env.RATE_LIMIT_MISSES ??= '10000';
process.env.ANALYTICS_SECRET ??= 'test-analytics-secret';
process.env.ADMIN_PASSWORD ??= 'test-admin-password';
