const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { loadConfig, loadDotEnv, loadTopics } = require('../src/config');
const { normalizeRawItem } = require('../src/crawler');
const { openDatabase } = require('../src/db');
const { seoulDay } = require('../src/key-pool');
const { NaverMobileSource } = require('../src/sources/naver-mobile');

const PAGE_SIZE = 15;
const REQUEST_SPACING_MS = 2000;

function parseDay(value) {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+date) || !date.toISOString().startsWith(value)) {
    throw new Error('Use YYYY-MM-DD dates');
  }
  return date;
}

async function main() {
  const [from, to] = process.argv.slice(2);
  const first = parseDay(from);
  const last = parseDay(to);
  if (first > last || to > seoulDay(new Date())) throw new Error('Invalid backfill date range');

  loadDotEnv();
  const config = loadConfig();
  const topics = loadTopics(config.topicsFile).filter((topic) => topic.enabled);
  const db = openDatabase(config.dbPath);
  try {
    const source = new NaverMobileSource({ searchUrl: config.mobileSearchUrl, timeoutMs: config.requestTimeoutMs });
    const report = path.join(path.dirname(config.dbPath), `backfill-${from}-${to}.jsonl`);
    const key = ({ day, topicId, query, sort }) => JSON.stringify([day, topicId, query, sort]);
    const successful = new Map();
    if (fs.existsSync(report)) {
      for (const line of fs.readFileSync(report, 'utf8').split(/\r?\n/).filter(Boolean)) {
        const result = JSON.parse(line);
        if (!result.error) successful.set(key(result), result);
      }
    }

    let nextRequestAt = 0;
    async function request(params) {
      await delay(Math.max(0, nextRequestAt - Date.now()));
      nextRequestAt = Date.now() + REQUEST_SPACING_MS;
      const started = performance.now();
      const page = await source.search(params);
      return { ...page, requestMs: Math.round(performance.now() - started) };
    }

    async function collect(day, topicId, query, sort) {
      const target = { day, topicId, query, sort };
      const saved = successful.get(key(target));
      if (saved) return saved;
      let result;
      try {
        let page;
        try {
          page = await request({ query, day, sort });
        } catch (error) {
          if (error.status && error.status < 500) throw error;
          await delay(1250);
          page = await request({ query, day, sort });
        }
        const identities = new Set();
        const records = [];
        for (const raw of page.items) {
          const record = normalizeRawItem(raw, { topicId, query, source: 'mobile-backfill' });
          if (!record || identities.has(record.identityKey)) continue;
          identities.add(record.identityKey);
          records.push(record);
        }
        result = {
          ...target, returned: page.rawCount, kept: records.length, inserted: db.ingestArticles(records),
          possiblyTruncated: page.hasMore || page.rawCount >= PAGE_SIZE,
          requestMs: page.requestMs
        };
      } catch (error) {
        result = { ...target, error: error.message, status: error.status, retryAfter: error.retryAfter };
      }
      fs.appendFileSync(report, `${JSON.stringify(result)}\n`);
      if ([401, 403, 429].includes(result.status)) throw new Error(`Backfill paused after HTTP ${result.status}`);
      return result;
    }

    const supplement = [];
    const results = [];
    for (let date = first; date <= last; date.setUTCDate(date.getUTCDate() + 1)) {
      const day = date.toISOString().slice(0, 10);
      const daily = [];
      for (const { id, queries } of topics) {
        for (const query of queries) {
          const newest = await collect(day, id, query, '1');
          daily.push(newest);
          if (newest.possiblyTruncated) supplement.push(newest);
        }
      }
      results.push(...daily);
      console.log(`${day} newest searches=${daily.length} failures=${daily.filter((row) => row.error).length}`);
    }
    console.log(`Starting relevance checks for ${supplement.length} potentially truncated searches`);
    for (const { day, topicId, query } of supplement) {
      results.push(await collect(day, topicId, query, '0'));
    }
    const failed = results.filter((row) => row.error).length;
    const inserted = results.reduce((sum, row) => sum + (row.inserted || 0), 0);
    console.log(`Backfill checkpoint total inserted=${inserted} failures=${failed} report=${report}`);
    if (failed) process.exitCode = 1;
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
