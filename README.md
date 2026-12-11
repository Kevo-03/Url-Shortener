# URL Shortener Service

[![NodeJS](https://img.shields.io/badge/node.js-6DA55F?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![NestJS](https://img.shields.io/badge/nestjs-%23E0234E.svg?style=for-the-badge&logo=nestjs&logoColor=white)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/postgresql-%23316192.svg?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/redis-%23DD0031.svg?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)

A URL shortening service built with **NestJS**, **PostgreSQL** and **Redis**. It allows users to shorten long URLs and redirect using short codes. It offers a **public web interface** for easy use and supports optional expiry.

You can try it out at <https://s.kivanct.me>, since it is deployed on render.com with free tier it can take 50 seconds to start up at your first request.
## Features

- **Public Web Interface** for easy URL shortening
- Generate short URLs for any valid long URL  
- Retrieve the original URL via redirection  
- Retrieve the short code generated for a specific URL, retrieve the one with the longest ttl if there are more than one.
- Expiry support for mappings  
- PostgreSQL as the durable source of truth
- Redis as a read-through cache for redirects (the service keeps working if Redis is down)
- Per-IP rate limiting, including protection against short-code guessing
- Click analytics: every redirect is recorded (browser, OS, device, referrer, unique visitors, bots) without slowing redirects
- Admin page and API (HTTP Basic auth): traffic overview, link search, per-link stats, and disabling links (takedowns)
- API versioning

## Tech Stack

- **Node.js** + **NestJS**  
- **PostgreSQL** (via [Drizzle ORM](https://orm.drizzle.team/), with drizzle-kit migrations)  
- **Redis** (cache only)  
- **TypeScript**  
- **Jest** for testing  


## Architecture

```
POST /v1/shorten ──► Postgres INSERT (unique code) ──► write-through to Redis
GET  /:code      ──► Redis hit? ──yes──► 302
                          │ no
                          ▼
                     Postgres (expires_at > now) ──► cache result in Redis ──► 302 / 404
GET  /v1/lookup  ──► Postgres (indexed by sha256(url))
```

- **Postgres** stores every link in the `urls` table (`code`, `long_url`, `url_hash`, `created_at`, `expires_at`). A link is live while `expires_at` is in the future. Expired rows are kept, so their history stays available, and since codes are unique an expired code is never handed out again.
- **Redis** only caches `code → long URL` under `url:<code>`. A cache entry never outlives its link (its TTL is `min(CACHE_TTL, time left)`), and unknown codes are cached as "not found" for `CACHE_MISS_TTL` seconds. When Redis reaches `maxmemory` it evicts with `allkeys-lfu`: a few links get most of the clicks, so the frequently used ones are kept, and new links that never get clicked are evicted first. On managed Redis, set this policy in the provider's settings. Redis can be flushed or lost at any time without losing data. If it's unreachable, requests go straight to Postgres.
- Migrations run automatically on startup, under a Postgres advisory lock so several instances can boot at once.

## Setup Instructions

### Prerequisites

- Node.js (v20+ recommended)  
- PostgreSQL (v14+)  
- Redis  
- pnpm or npm  

### Installation

```bash
pnpm install
```

### Create `.env` file

```bash
PORT= # Port the NestJS server will run on

# Postgres (primary store). Add ?sslmode=require if your provider needs TLS.
DATABASE_URL= # e.g. postgres://shorturl:shorturl@localhost:5432/shorturl

# Redis (cache only)
REDIS_URI= # e.g. redis://localhost:6379/0
CACHE_TTL= # Optional. Max seconds a link stays cached (default 86400)
CACHE_MISS_TTL= # Optional. Seconds an unknown code is cached as 404 (default 60, 0 disables)

# Rate limiting (requests per client IP per minute). See "Rate Limiting" below.
TRUST_PROXY= # Set when behind a reverse proxy / load balancer, e.g. 1 for one hop. Default: off
RATE_LIMIT_ENABLED= # Optional. false disables rate limiting (default true)
RATE_LIMIT_SHORTEN= # Optional. POST /v1/shorten (default 10)
RATE_LIMIT_LOOKUP= # Optional. GET /v1/lookup (default 30)
RATE_LIMIT_MISSES= # Optional. Unknown short codes (default 20)
RATE_LIMIT_DEFAULT= # Optional. Any other route, incl. redirects (default 300)

# Admin area. See "Admin API" below.
ADMIN_PASSWORD= # Unset → admin area disabled (404). Use a long random password.
ADMIN_USERNAME= # Optional (default admin)
ADMIN_AUTH_MAX_FAILURES= # Optional. Failed logins per client per 15 min before a 15 min block (default 10)

# Analytics. See "Click Analytics" below.
ANALYTICS_SECRET= # Required unless ANALYTICS_ENABLED=false. Any long random string, e.g. `openssl rand -hex 32`
ANALYTICS_ENABLED= # Optional. false disables click recording (default true)
ANALYTICS_FLUSH_INTERVAL_MS= # Optional. How often buffered clicks are written (default 5000)
ANALYTICS_BATCH_SIZE= # Optional. Write as soon as this many clicks are waiting (default 500)
ANALYTICS_MAX_BUFFER= # Optional. Max clicks held in memory while the DB is unavailable (default 10000)

SHORTENER_PROXY_BASE_URL= # The base URL used for generating short links (usually your frontend or proxy URL)

DEFAULT_TTL= # Default Time-To-Live (TTL) for shortened URLs in seconds (e.g., 30 days = 2592000)
```
`.env.<NODE_ENV>` (e.g. `.env.development`, `.env.test`) is loaded first, then `.env`.

### Start Postgres and Redis

#### Using Docker Compose (Recommended)

```bash
# Postgres on localhost:5432 (user/password/db: shorturl) and Redis on localhost:6379
docker compose -f docker-compose.dev.yml up -d postgres redis
```

Set `POSTGRES_PORT` to publish Postgres on another host port if 5432 is taken.

For production, `docker-compose.yml` runs the API with Postgres (persistent volume) and Redis (LFU cache, no persistence). `POSTGRES_PASSWORD` is required:

```bash
POSTGRES_PASSWORD=change-me docker compose up -d
```

#### Manual Setup

```bash
createdb shorturl
redis-server --maxmemory 256mb --maxmemory-policy allkeys-lfu --save "" --appendonly no
```

### Migrations

The schema lives in `src/database/schema.ts`, and the generated SQL migrations live in `drizzle/` (commit them). Pending migrations are applied on startup. Set `DATABASE_MIGRATE_ON_START=false` to run them yourself instead.

```bash
pnpm db:generate --name <change_name>   # after editing src/database/schema.ts
pnpm db:migrate                         # apply pending migrations manually
pnpm db:studio                          # browse the data in Drizzle Studio
```

### Start the server

```bash
pnpm run start:dev
# or
pnpm run start
```


## Running Tests

The e2e tests use a real Postgres (Redis is mocked). Start the throwaway test database, which listens on port 5433 and keeps its data in tmpfs, and point `.env.test` at it:

```bash
pnpm test:db:up
echo 'DATABASE_URL=postgres://shorturl:shorturl@localhost:5433/shorturl_test' >> .env.test
pnpm run test:e2e
```

The test setup drops and recreates the `public` schema of that database before each run.

## API Usage

### GET `/`

**Description:** Returns the public HTML form for shortening URLs.

---

### POST `/v1/shorten`

**Description:** Shorten a long URL. Publicly accessible.

**Request Body:**
```json
{
  "url": "https://example.com/very/long/url",
  "ttl": 3600
}
```

**cURL Request:**
```bash
curl -X POST http://localhost:3000/v1/shorten \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com/very/long/url", "ttl": 3600}'
```

**Response:**
```json
{
    "shortUrl": "http://localhost:3000/nVkTz",
    "shortCode": "nVkTz",
    "ttl": 600
}
```

---

### GET `/:code`

**Description:** Redirects to the original long URL.

**cURL Request:**
```bash
curl -i http://localhost:3000/nXFjJ
```

Responds with a `302` redirect or `404 Not Found`.

Redirects are `302 Found` with `Cache-Control: no-store`, not `301`. Browsers cache a 301 indefinitely and stop contacting the server, so later clicks would go uncounted, and an expired or removed link would keep redirecting for anyone who had already opened it.

**Example 302 Response**

```bash
HTTP/1.1 302 Found
X-Powered-By: Express
Cache-Control: no-store
Location: https://example.com/very/long/url
Vary: Accept
Content-Type: text/plain; charset=utf-8
Content-Length: 55
Date: Fri, 11 Dec 2026 18:58:13 GMT
Connection: keep-alive
Keep-Alive: timeout=5

Found. Redirecting to https://example.com/very/long/url
```

---

### GET `/v1/lookup`

**Description:** Returns the generated short code for the given url. If more than one active short code exists, returns the one with the longest remaining ttl.

**cURL Request:**
```bash
curl -G http://localhost:3000/v1/lookup \
  --data-urlencode "url=https://example.com/very/long/url"
```

**Response:**
```json
{
   "code": "nXFjJ",
    "ttl": 2834
}
```

## Expiry

- Shortened URLs expire based on TTL (default or custom).  
- Expired links are never served: reads filter on `expires_at`, and cache entries expire no later than the link itself.  
- Expired links stay in Postgres, so their history remains available. Their codes are never reused.  
- If a URL is expired, service responds with `404`.

## Rate Limiting

Limits are per client IP, per 1-minute window. "10/min" means up to 10 requests in a window; the next one gets `429 Too Many Requests` with a `Retry-After` header (seconds), and the client is blocked until the window ends.

| Route | Default limit | Why |
|---|---|---|
| `POST /v1/shorten` | 10/min | creating links is the main spam/phishing vector |
| `GET /v1/lookup` | 30/min | reveals whether a URL has been shortened |
| `GET /:code` returning 404 | 20/min | stops short-code guessing |
| everything else, incl. successful redirects | 300/min | generous, since many users can share one IP |

- **Code guessing:** after too many unknown codes, *all* short-link requests from that client get 429 until the block ends, valid codes included. Otherwise a guesser could still tell a redirect from a rejection. Paths that can't be codes (e.g. `/favicon.ico`) don't count.
- **IPv6:** addresses are grouped per /64, so rotating through one block of addresses doesn't help.
- **Shared and safe to lose:** counters live in Redis, so limits hold across instances. If Redis is down, each instance keeps counting in memory instead of failing requests.
- **Behind a proxy:** set `TRUST_PROXY` (usually `1`) when a reverse proxy or load balancer sits in front of the app (nginx, Render, DigitalOcean App Platform, Cloudflare, ...). Otherwise every request appears to come from the proxy and all users share one limit. Don't set it when clients connect directly: they could then fake their IP with an `X-Forwarded-For` header.
- Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers.

For large floods (DDoS), put an edge service such as Cloudflare in front as well: app-level limits still let every request reach Node.

## Click Analytics

Every successful redirect (302) is recorded in the `clicks` table. 404s and rate-limited requests are not.

| Column | Source |
|---|---|
| `clicked_at` | time of the click |
| `referrer_host` | host of the `Referer` header only (e.g. `t.co`), never the full URL |
| `browser`, `os`, `device` | parsed from the `User-Agent` |
| `is_bot` | link-preview bots and scripts (Slackbot, WhatsApp, curl, empty User-Agent, ...) |
| `visitor_hash` | HMAC of day + IP + User-Agent, keyed with `ANALYTICS_SECRET`: counts unique visitors per day without storing IPs. The same visitor gets a new hash each day. |
| `country` | not filled yet |

**Recording never slows redirects.** After the 302 is sent, the click goes into an in-memory buffer, which is written to Postgres in one batch insert:
- every `ANALYTICS_FLUSH_INTERVAL_MS` (5s),
- as soon as `ANALYTICS_BATCH_SIZE` (500) clicks are waiting,
- and on shutdown (SIGTERM/SIGINT), so redeploys don't lose clicks.

If an insert fails, the batch is kept and retried on the next flush. While the database is unavailable the buffer holds at most `ANALYTICS_MAX_BUFFER` clicks; beyond that, clicks are dropped and a warning is logged. A hard crash can lose up to one flush interval of clicks.

Keep `ANALYTICS_SECRET` stable: changing it changes every visitor hash, so unique-visitor counts for the current day would double-count.

## Admin Page

Open `/admin` in a browser (e.g. `http://localhost:3000/admin`) and log in with `ADMIN_USERNAME` / `ADMIN_PASSWORD` when the browser asks.

- **Overview:** clicks and unique visitors per day, top links, referrers, browsers, operating systems, devices.
- **Links:** search by code or URL, filter by status (active / expired / disabled), sort by newest or most clicked.
- **Link detail:** the same stats for one link, plus a **Disable link** button.
- Date range presets (7/30/90 days) or custom dates (UTC days), and an **Include bots** toggle.

The page is plain HTML/CSS/JS served by the app (Chart.js is served from `node_modules`, no CDN) with a strict Content-Security-Policy. Everything shown from the database is inserted as text, so a malicious long URL can't run script in the admin's browser.

### Disabling links

A disabled link stops redirecting immediately (its cache entry is cleared), is hidden from `/v1/lookup`, and keeps its stats. It can be enabled again. If Redis is unreachable while disabling, the response says `cacheInvalidated: false`: a stale cache entry could then keep redirecting until it expires (at most `CACHE_TTL`).

## Admin API

All routes under `/admin` need HTTP Basic auth with `ADMIN_USERNAME` / `ADMIN_PASSWORD`. Serve the app over HTTPS: Basic auth sends the password with every request.

- Without `ADMIN_PASSWORD`, the admin area answers `404`.
- Wrong or missing credentials get `401` with `WWW-Authenticate`, so browsers show a login prompt.
- More than `ADMIN_AUTH_MAX_FAILURES` failed logins from one client within 15 minutes block it for 15 minutes (`429`), even with the right password.
- Requests that change data (`POST`) also need the header `X-Requested-With: shorturl-admin` (`403` otherwise). Browsers send Basic auth credentials on cross-site requests too; the custom header stops other websites from triggering admin actions (CSRF).

Common query parameters:

| Param | Default | Meaning |
|---|---|---|
| `from`, `to` | last 30 days | date range, `YYYY-MM-DD`, UTC days, inclusive |
| `bots` | `false` | include bot clicks in the stats (`botClicks` is always reported) |

### GET `/admin/api/overview`

Totals (`links`, `activeLinks`, `disabledLinks`, `clicks`, `botClicks`), `clicksPerDay` (every day in the range, with `uniqueVisitors`), `topLinks`, and breakdowns by `referrers`, `browsers`, `os` and `devices` (top 10 each; `value: null` means unknown, or for referrers a direct visit).

```bash
curl -u admin:$ADMIN_PASSWORD "http://localhost:3000/admin/api/overview?from=2026-12-01&to=2026-12-31"
```

### GET `/admin/api/links`

Paginated link list with click counts and last click time.

| Param | Default | Meaning |
|---|---|---|
| `q` | | exact code, or text contained in the long URL |
| `status` | `all` | `all`, `active`, `expired`, `disabled` |
| `sort` | `created` | `created` (newest first) or `clicks` (most first) |
| `page`, `pageSize` | `1`, `25` | `pageSize` at most 100 |

### GET `/admin/api/links/:code`

One link: details, `status`, totals (`allTimeClicks`, plus `clicks` / `botClicks` in the range), `clicksPerDay` and the same breakdowns as the overview. `404` if the code doesn't exist.

### POST `/admin/api/links/:code/disable` and `/enable`

Takes a link down or brings it back. Returns `{ code, disabled, cacheInvalidated }`.

```bash
curl -u admin:$ADMIN_PASSWORD -X POST -H 'X-Requested-With: shorturl-admin' \
  http://localhost:3000/admin/api/links/nVkTz/disable
```

Unique visitors are counted per day: visitor hashes rotate daily (see Click Analytics), so the same person on two days counts twice.

## Migrating from the Redis-only version

Earlier versions stored links only in Redis (`short:<code>` keys). To copy them into Postgres with their remaining TTLs:

```bash
OLD_REDIS_URI=redis://old-host:6379/0 DATABASE_URL=postgres://... pnpm migrate:redis-to-postgres
```

The script is idempotent: codes already in Postgres are skipped. After that, the old Redis can be reused as the cache (the new keys use the `url:` prefix, so they don't clash) or replaced.


