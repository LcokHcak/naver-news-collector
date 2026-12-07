# Naver News Incremental Collector Design

## Goal

Build a runnable, self-hosted service that incrementally collects Naver news for the initial medical-aesthetics, K-beauty, and finance topic groups, deduplicates articles, persists them, and exposes health, statistics, query, and export capabilities.

## Constraints and decisions

- Use NAVER API HUB's official news search endpoint as the structured primary source.
- Support multiple API credentials in a quota-aware pool to aggregate daily allowances.
- Add a credential-free mobile-search fallback so a single API allowance is not the sole throughput ceiling.
- Poll incrementally: fetch only until articles from the previous successful cursor/poll are seen.
- Do not bypass Naver authentication, quotas, CAPTCHA controls, or site protections. "Break the limit" means route across multiple legitimately owned API keys and use a fallback public web source responsibly.
- Use Node.js built with the standard library (`fetch`, `node:sqlite`, `node:http`, `node:test`) to minimize deployment dependencies.
- Default HTTP binds to `127.0.0.1`, not all interfaces.
- Do not persist API secrets except through environment configuration. Store daily API usage counters, not secret values.
- Topic queries remain explicit configuration; a keyword search API does not expose a literal all-portal news feed.

## Architecture

```text
config/topics.json
       |
Scheduler (per-topic, default 60s, key-pool adaptive)
       |
Source router ---- API HUB source (multi-key pool)
       |         \-- Mobile search source (fallback)
       |
Parser + URL/title normalization
       |
SQLite (articles, article_sources, article_aliases, runs, api_usage)
       |
HTTP API + minimal dashboard + JSONL/CSV export CLI
```

## Components

- `src/config.js`: parse environment and validate topic config; never print secrets.
- `src/api-key-pool.js`: select least-used valid key, record usage, rotate on auth/429, enforce per-key daily budget.
- `src/sources/naver-api-hub.js`: official API client with timeout, bounded retries, structured errors.
- `src/sources/naver-mobile.js`: fallback parser for the mobile news-search page; no credential use.
- `src/parser.js`: decode HTML entities, normalize whitespace, canonicalize URLs, extract `.title`/`.link`/`.originallink`/`.pubDate`.
- `src/db.js`: migrations and parameterized statements; dedupe by canonical Naver article ID and canonical original URL; record query-source aliases.
- `src/scheduler.js`: non-overlapping polling cycles; adaptive interval; per-topic cursor; stop pagination after overlap; persist run metrics.
- `src/crawler.js`: orchestration independent of HTTP; testable with injected source/database.
- `src/http.js`: JSON API, SSE stream, health, dashboard, admin-only manual run.
- `src/index.js`: service entry point and graceful shutdown.
- `scripts/export.js`: bounded export by date range/topic to JSONL or CSV.
- `test/*.test.js`: behavior tests with injected fake sources for deterministic testing.

## Deduplication policy

1. Prefer canonical Naver article identity when a URL matches `n.news.naver.com/article/{officeId}/{articleId}`.
2. Otherwise use a canonicalized original URL.
3. Strip fragments and known tracking parameters (`utm_*`, `ref`, `source`, etc.).
4. Normalize titles only for a secondary exact-title duplicate signal; never merge solely on title unless the canonical URL and publisher host both match.
5. Keep all query occurrences in `article_aliases` so duplicates are visible without creating duplicate article rows.

## API contract

- `GET /healthz`: liveness and last successful crawl age.
- `GET /api/v1/stats`: article counts, recent run status, key-pool budget.
- `GET /api/v1/topics`: configured groups and query state.
- `GET /api/v1/articles?topic=&q=&from=&to=&limit=&cursor=`: cursor-paginated article list.
- `GET /api/v1/stream?since=`: server-sent events for newly inserted articles and crawl summaries.
- `POST /api/v1/admin/crawl`: requires `ADMIN_TOKEN` when configured; triggers one background cycle.
- `GET /`: minimal auto-refreshing dashboard.

## Failure behavior

- API 401/403 rotates credentials; exhausted or missing credentials route to mobile fallback.
- API 429 respects `Retry-After` and marks the key cooling down.
- Timeouts use bounded backoff and never overlap scheduler ticks.
- A source failure does not erase prior data or block other topics.
- If the first page contains no previously seen article, paginate with a bounded maximum page count until overlap.
- HTML changes fail closed with a logged parse error and no false article insertion.

## Testing

- Unit tests for canonical URLs, HTML cleanup, date parsing, key selection, rate-limit rotation.
- Fixture tests for API Hub and mobile-search HTML shapes.
- Integration test for repeated crawls: same article appears once while alias occurrences increment.
- HTTP tests for pagination validation, health, and manual-run authorization.
- Golden-path run with fixture sources and a temporary SQLite database.
- Manual smoke test against live Naver API/mobile source when network and credentials permit.

## Operational defaults

- `POLL_INTERVAL_MS=60000`
- `MAX_PAGES_PER_QUERY=10`
- `PAGE_SIZE=100`
- `SOURCE_MODE=auto` (`api`, `mobile`, or `auto`)
- `API_DAILY_LIMIT_PER_KEY=25000`
- `DB_PATH=./data/naver-news.sqlite`
- Initial topics are enabled in `config/topics.json`; future groups are additive.
