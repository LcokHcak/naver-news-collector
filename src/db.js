const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identity_key TEXT NOT NULL UNIQUE,
  naver_article_id TEXT,
  canonical_url TEXT NOT NULL,
  original_url TEXT,
  title TEXT NOT NULL,
  title_fingerprint TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  publisher_host TEXT,
  published_at TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  source TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_articles_naver_article_id
  ON articles(naver_article_id) WHERE naver_article_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_articles_canonical_url ON articles(canonical_url);
CREATE INDEX IF NOT EXISTS idx_articles_original_url ON articles(original_url);
CREATE INDEX IF NOT EXISTS idx_articles_published ON articles(published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_articles_title_fp ON articles(title_fingerprint);
CREATE TABLE IF NOT EXISTS article_topics (
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  topic_id TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY(article_id, topic_id)
);
CREATE INDEX IF NOT EXISTS idx_article_topics_topic ON article_topics(topic_id, article_id);
CREATE TABLE IF NOT EXISTS article_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  topic_id TEXT NOT NULL,
  query_text TEXT NOT NULL,
  source TEXT NOT NULL,
  naver_url TEXT,
  original_url TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  UNIQUE(article_id, topic_id, query_text, source)
);
CREATE INDEX IF NOT EXISTS idx_aliases_article ON article_aliases(article_id);
CREATE TABLE IF NOT EXISTS crawl_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  seen_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS api_usage (
  key_id TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(key_id, day)
);
`;

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);

  const findByAlias = db.prepare(`
    SELECT id FROM articles
    WHERE identity_key = ?
       OR (naver_article_id IS NOT NULL AND naver_article_id = ?)
       OR ((? IS NULL OR naver_article_id IS NULL) AND
           (canonical_url IN (?, ?) OR original_url IN (?, ?)))
    ORDER BY (identity_key = ?) DESC, id
    LIMIT 1
  `);
  const insertArticle = db.prepare(`
    INSERT INTO articles (
      identity_key, naver_article_id, canonical_url, original_url, title,
      title_fingerprint, description, publisher_host, published_at,
      first_seen_at, last_seen_at, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const touchArticle = db.prepare(`
    UPDATE articles SET
      last_seen_at = MAX(last_seen_at, ?),
      original_url = COALESCE(original_url, ?),
      description = CASE WHEN length(description) < length(?) THEN ? ELSE description END
    WHERE id = ?
  `);
  const upsertTopic = db.prepare(`
    INSERT INTO article_topics(article_id, topic_id, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(article_id, topic_id) DO UPDATE SET last_seen_at = MAX(last_seen_at, excluded.last_seen_at)
  `);
  const upsertAlias = db.prepare(`
    INSERT INTO article_aliases(
      article_id, topic_id, query_text, source, naver_url, original_url,
      first_seen_at, last_seen_at, hit_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(article_id, topic_id, query_text, source) DO UPDATE SET
      last_seen_at = MAX(last_seen_at, excluded.last_seen_at),
      naver_url = COALESCE(excluded.naver_url, article_aliases.naver_url),
      original_url = COALESCE(excluded.original_url, article_aliases.original_url),
      hit_count = article_aliases.hit_count + 1
  `);

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function writeArticle(record, seenAt) {
    if (!record || !record.identityKey || !record.canonicalUrl || !record.title || !record.titleFingerprint) {
      throw new Error('article record is missing required fields');
    }
    if (!record.topicId || !record.query || !record.source) {
      throw new Error('article occurrence is missing topicId, query, or source');
    }
    const origin = record.originalUrl || null;
    const naverId = record.naverArticleId || null;
    const description = record.description || '';
    const existing = findByAlias.get(record.identityKey, naverId, naverId,
      record.canonicalUrl, origin, record.canonicalUrl, origin, record.identityKey);
    let articleId;
    if (existing) {
      articleId = existing.id;
      touchArticle.run(seenAt, origin, description, description, articleId);
    } else {
      const publishedAt = record.publishedAt && !Number.isNaN(Date.parse(record.publishedAt))
        ? new Date(record.publishedAt).toISOString()
        : seenAt;
      const result = insertArticle.run(
        record.identityKey,
        naverId,
        record.canonicalUrl,
        origin,
        record.title,
        record.titleFingerprint,
        description,
        record.publisherHost || null,
        publishedAt,
        seenAt,
        seenAt,
        record.source
      );
      articleId = Number(result.lastInsertRowid);
    }
    upsertTopic.run(articleId, record.topicId, seenAt, seenAt);
    upsertAlias.run(
      articleId, record.topicId, record.query, record.source, record.canonicalUrl, origin, seenAt, seenAt
    );
    return { articleId, inserted: !existing };
  }

  function ingestArticle(record, now = new Date()) {
    const seenAt = new Date(now).toISOString();
    return transaction(() => writeArticle(record, seenAt));
  }

  function ingestArticles(records, now = new Date()) {
    const seenAt = new Date(now).toISOString();
    return transaction(() => {
      let inserted = 0;
      for (const record of records) {
        if (writeArticle(record, seenAt).inserted) inserted += 1;
      }
      return inserted;
    });
  }

  function countArticles(filters = {}) {
    let sql = 'SELECT COUNT(DISTINCT a.id) AS count FROM articles a';
    const args = [];
    if (filters.topicId) {
      sql += ' JOIN article_topics t ON t.article_id = a.id AND t.topic_id = ?';
      args.push(filters.topicId);
    }
    if (filters.q) {
      sql += ' WHERE (a.title LIKE ? ESCAPE \'\\\' OR a.description LIKE ? ESCAPE \'\\\')';
      const escaped = `%${String(filters.q).replace(/[\\%_]/g, '\\$&')}%`;
      args.push(escaped, escaped);
    }
    return Number(db.prepare(sql).get(...args).count);
  }

  function listArticles(filters = {}) {
    const limit = Math.max(1, Math.min(Number(filters.limit) || 50, 200));
    const clauses = [];
    const args = [];
    if (filters.topicId) {
      clauses.push('EXISTS (SELECT 1 FROM article_topics t WHERE t.article_id = a.id AND t.topic_id = ?)');
      args.push(filters.topicId);
    }
    if (filters.from) {
      clauses.push('a.published_at >= ?');
      args.push(new Date(filters.from).toISOString());
    }
    if (filters.to) {
      clauses.push('a.published_at <= ?');
      args.push(new Date(filters.to).toISOString());
    }
    if (filters.q) {
      clauses.push('(a.title LIKE ? ESCAPE \'\\\' OR a.description LIKE ? ESCAPE \'\\\')');
      const escaped = `%${String(filters.q).replace(/[\\%_]/g, '\\$&')}%`;
      args.push(escaped, escaped);
    }
    if (filters.cursor) {
      let cursor;
      try {
        cursor = JSON.parse(Buffer.from(filters.cursor, 'base64url').toString('utf8'));
      } catch {
        throw new Error('invalid cursor');
      }
      clauses.push('(a.published_at < ? OR (a.published_at = ? AND a.id < ?))');
      args.push(cursor.publishedAt, cursor.publishedAt, Number(cursor.id));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT a.*,
        (SELECT group_concat(topic_id, ',') FROM article_topics t WHERE t.article_id = a.id) AS topic_ids
      FROM articles a
      ${where}
      ORDER BY a.published_at DESC, a.id DESC
      LIMIT ?
    `).all(...args, limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((row) => ({
        id: row.id,
        identityKey: row.identity_key,
        naverArticleId: row.naver_article_id,
        url: row.canonical_url,
        originalUrl: row.original_url,
        title: row.title,
        description: row.description,
        publisherHost: row.publisher_host,
        publishedAt: row.published_at,
        firstSeenAt: row.first_seen_at,
        source: row.source,
        topics: row.topic_ids ? row.topic_ids.split(',') : []
      })),
      nextCursor: hasMore && last
        ? Buffer.from(JSON.stringify({ publishedAt: last.published_at, id: last.id })).toString('base64url')
        : null
    };
  }

  function getAliases(articleId) {
    return db.prepare(`
      SELECT topic_id AS topicId, query_text AS query, source, hit_count AS hitCount,
             first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt
      FROM article_aliases WHERE article_id = ? ORDER BY id
    `).all(articleId);
  }

  function getApiUsage(keyId, day) {
    const row = db.prepare('SELECT calls FROM api_usage WHERE key_id = ? AND day = ?').get(keyId, day);
    return row ? Number(row.calls) : 0;
  }

  function setApiUsage(keyId, day, calls) {
    db.prepare(`
      INSERT INTO api_usage(key_id, day, calls) VALUES (?, ?, ?)
      ON CONFLICT(key_id, day) DO UPDATE SET calls = excluded.calls
    `).run(keyId, day, Number(calls));
  }

  function listApiUsage(day) {
    return db.prepare('SELECT key_id AS keyId, calls FROM api_usage WHERE day = ? ORDER BY key_id')
      .all(day)
      .map((row) => ({ keyId: row.keyId, calls: Number(row.calls) }));
  }

  function beginRun(startedAt) {
    const result = db.prepare(`
      INSERT INTO crawl_runs(started_at, status) VALUES (?, 'running')
    `).run(startedAt);
    return Number(result.lastInsertRowid);
  }

  function finishRun(id, summary) {
    const details = JSON.stringify({ queries: summary.queries || [] }).slice(0, 20000);
    db.prepare(`
      UPDATE crawl_runs SET
        finished_at = ?, status = ?, inserted_count = ?, seen_count = ?, error_count = ?, details_json = ?
      WHERE id = ?
    `).run(
      summary.finishedAt || new Date().toISOString(),
      summary.status || 'success',
      Number(summary.inserted) || 0,
      Number(summary.seen) || 0,
      Array.isArray(summary.errors) ? summary.errors.length : (Number(summary.errorCount) || 0),
      details,
      id
    );
  }

  function getLastRun() {
    const row = db.prepare(`
      SELECT id, started_at, finished_at, status, inserted_count, seen_count, error_count, details_json
      FROM crawl_runs ORDER BY id DESC LIMIT 1
    `).get();
    if (!row) return null;
    return {
      id: row.id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      status: row.status,
      insertedCount: Number(row.inserted_count),
      seenCount: Number(row.seen_count),
      errorCount: Number(row.error_count)
    };
  }

  function getStats() {
    const topicCounts = db.prepare(`
      SELECT topic_id AS topicId, COUNT(*) AS count
      FROM article_topics GROUP BY topic_id ORDER BY topic_id
    `).all().map((row) => ({ topicId: row.topicId, count: Number(row.count) }));
    return {
      totalArticles: countArticles(),
      topicCounts,
      lastRun: getLastRun()
    };
  }

  function close() { db.close(); }

  return {
    db, ingestArticle, ingestArticles, countArticles, listArticles, getAliases,
    getApiUsage, setApiUsage, listApiUsage,
    beginRun, finishRun, getLastRun, getStats, close
  };
}

module.exports = { openDatabase };

