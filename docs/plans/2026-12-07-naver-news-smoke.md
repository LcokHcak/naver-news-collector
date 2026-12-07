# Naver News Collector Smoke Test

> **For Codex:** Run `npm test` and `npm run check` before completion.

**Goal:** Verify repeated crawls deduplicate identical Naver articles while retaining alias occurrences.

**Architecture:** Use an in-memory SQLite database and a fake two-page source; run the same crawl twice.

**Tech Stack:** Node.js, `node:test`, `node:sqlite`.

---

### Task 1: Repeat crawl smoke test

**Files:**
- Create: `test/smoke.test.js`

**Step 1:** Create a fake source returning one article then an empty page.

**Step 2:** Run the crawl twice.

**Step 3:** Assert one article and one alias whose hit count is two.

**Step 4:** Run `npm test`; expected all tests pass.

**Step 5:** Run `npm run check`; expected syntax check passes.
