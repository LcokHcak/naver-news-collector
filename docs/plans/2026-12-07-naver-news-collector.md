# Naver News Collector Implementation Plan

> **For Codex:** Execute this plan with test-driven development. Run every verification command and inspect the output before proceeding.

**Goal:** Build a dependency-light Node.js service that incrementally collects, deduplicates, stores, and serves Naver news for medical-aesthetics, K-beauty, and finance topic groups.

**Architecture:** Official NAVER API HUB clients rotate across a quota-aware credential pool; a mobile-search parser acts as fallback. A non-overlapping scheduler polls configured topic queries, normalizes and deduplicates results in SQLite, then exposes a read API and SSE stream.

**Tech Stack:** Node.js 22+, CommonJS, `node:test`, `node:sqlite`, `node:http`, built-in `fetch`.

---

### Task 1: Project bootstrap and configuration

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `config/topics.json`
- Create: `src/config.js`
- Test: `test/config.test.js`

**Step 1:** Write tests for environment parsing, no-secret logging, interval bounds, and validation of topic/query shapes.

**Step 2:** Run `npm test -- test/config.test.js`; confirm failure because `src/config.js` does not exist.

**Step 3:** Implement configuration loading and validation with safe defaults. Do not read `.env` silently in tests.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add collector configuration`.

### Task 2: Normalization and deduplication primitives

**Files:**
- Create: `src/normalize.js`
- Test: `test/normalize.test.js`

**Step 1:** Write failing tests for Naver article identity, original-URL canonicalization, tracking-parameter removal, HTML entity decoding, whitespace cleanup, and invalid dates.

**Step 2:** Run the focused tests and confirm the expected missing-module failure.

**Step 3:** Implement minimal pure functions: `canonicalizeUrl`, `naverArticleId`, `cleanText`, `parsePubDate`, and `titleFingerprint`. Use `URL`, bounded input lengths, and deterministic SHA-256.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add article normalization`.

### Task 3: SQLite persistence

**Files:**
- Create: `src/db.js`
- Test: `test/db.test.js`

**Step 1:** Write failing tests for schema initialization, first insert, idempotent insert, alias occurrence accumulation, cursor pagination, date filtering, and parameterized search.

**Step 2:** Run focused tests; confirm missing module failure.

**Step 3:** Implement migrations and prepared statements with `node:sqlite`. Use transactions where needed. Add indexes for canonical IDs, publication time, topic, and query.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: persist and deduplicate articles`.

### Task 4: API key pool

**Files:**
- Create: `src/key-pool.js`
- Test: `test/key-pool.test.js`

**Step 1:** Write failing tests for least-used selection, hourly/day reset in Asia/Seoul, cooldown handling, exhausted-key fallback, and secret-safe summaries.

**Step 2:** Run tests; confirm missing module failure.

**Step 3:** Implement pool over usage records in SQLite and in-memory cooldowns. Validate credential pairs at startup.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add quota-aware credential pool`.

### Task 5: Source clients and mobile fallback parser

**Files:**
- Create: `src/sources/naver-api-hub.js`
- Create: `src/sources/naver-mobile.js`
- Test: `test/sources.test.js`
- Fixture: `test/fixtures/api-news.json`
- Fixture: `test/fixtures/mobile-news.html`

**Step 1:** Capture sanitized fixtures from the documented API response shape and the real mobile page's embedded item model.

**Step 2:** Write failing tests for request URL construction, official headers, timeout/abort behavior, 401/429 rotation signals, mobile item extraction, and malformed HTML.

**Step 3:** Implement source interfaces returning `{ items, total, rawCount }`; never log headers or credential values.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add Naver news sources`.

### Task 6: Crawler and incremental scheduler

**Files:**
- Create: `src/crawler.js`
- Create: `src/scheduler.js`
- Test: `test/crawler.test.js`
- Test: `test/scheduler.test.js`

**Step 1:** Write failing crawler tests for first-scan pagination, stop-on-overlap pagination, duplicate query occurrences, fallback routing, and partial-failure isolation.

**Step 2:** Run focused tests; confirm missing-module failures.

**Step 3:** Implement one-cycle orchestration with injectable clock/source/database. Implement the scheduler so cycles never overlap and per-source failures do not stop other topics.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add incremental crawler`.

### Task 7: HTTP API, dashboard, and export CLI

**Files:**
- Create: `src/http.js`
- Create: `src/server.js`
- Create: `src/index.js`
- Create: `scripts/export.js`
- Test: `test/http.test.js`
- Test: `test/export.test.js`

**Step 1:** Write failing tests for validation, pagination, health status, admin-token authorization, SSE headers, and export escaping.

**Step 2:** Run focused tests; confirm missing-module failures.

**Step 3:** Implement the read API, dashboard, SSE, admin trigger, export, graceful shutdown, and safe default binding to `127.0.0.1`.

**Step 4:** Run tests; expect all pass.

**Step 5:** Commit `feat: add API and operations tooling`.

### Task 8: Documentation and live smoke verification

**Files:**
- Create: `README.md`
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `docs/NAVER_API_HUB.md`
- Test: `test/smoke.test.js`

**Step 1:** Write fixture-based smoke test that runs a crawl and verifies exactly one stored article after duplicate input.

**Step 2:** Run it; confirm failure before wiring the final composition root.

**Step 3:** Wire the composition root and document credential setup, topic configuration, service start, export, backup, and rate-limit management.

**Step 4:** Run `npm test`, `npm run check`, and a one-shot crawl against a local fixture. If credentials are available, run a bounded live API and mobile-source probe.

**Step 5:** Commit `docs: document Naver collector operations`.

## Final verification checklist

- `npm test` exits 0 with all tests passing.
- `node --check` passes for every source file.
- Service starts with no credentials and reports mobile-only degradation without crashing.
- Two repeated fixture crawls insert one article and at least two alias occurrences.
- A malformed source response causes zero false inserts.
- API keys never appear in HTTP responses or logs.
- HTTP server defaults to `127.0.0.1`.
- Export output is escaped and bounded.
