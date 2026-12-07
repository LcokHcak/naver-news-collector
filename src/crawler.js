const { cleanText, parsePubDate, canonicalizeUrl, naverArticleId, titleFingerprint } = require('./normalize');

class SourceRouter {
  constructor(sources) {
    this.sources = sources.filter(Boolean);
    this.errors = [];
  }

  async search(request) {
    for (const source of this.sources) {
      try {
        const result = await source.search(request);
        return { ...result, source: source.name };
      } catch (error) {
        this.errors.push({ source: source.name, code: error.code || 'SOURCE_ERROR', message: error.message });
      }
    }
    const error = new Error('all news sources failed');
    error.cause = this.errors.slice();
    throw error;
  }
}

function normalizeRawItem(raw, context) {
  const title = cleanText(raw && raw.title);
  const link = canonicalizeUrl(raw && raw.link);
  const originalUrl = canonicalizeUrl(raw && raw.originallink);
  if (!title || (!link && !originalUrl)) return null;
  const naverId = naverArticleId(link) || naverArticleId(originalUrl);
  const canonicalUrl = naverId ? (link || originalUrl) : (originalUrl || link);
  let publisherHost = null;
  if (originalUrl) {
    try { publisherHost = new URL(originalUrl).hostname.toLowerCase(); } catch {}
  }
  return {
    identityKey: naverId ? `naver:${naverId}` : `url:${canonicalUrl}`,
    naverArticleId: naverId,
    canonicalUrl,
    originalUrl: originalUrl && originalUrl !== canonicalUrl ? originalUrl : null,
    title: title.slice(0, 1000),
    titleFingerprint: titleFingerprint(title),
    description: cleanText(raw.description).slice(0, 5000),
    publisherHost,
    publishedAt: parsePubDate(raw.pubDate),
    source: context.source,
    topicId: context.topicId,
    query: context.query
  };
}

class Crawler {
  constructor({ db, sourceRouter, maxPages = 10, pageSize = 100, now = () => new Date(), logger = console }) {
    this.db = db;
    this.sourceRouter = sourceRouter;
    this.maxPages = maxPages;
    this.pageSize = pageSize;
    this.now = now;
    this.logger = logger;
  }

  async runCycle(topics) {
    const startedAt = this.now().toISOString();
    let inserted = 0;
    let seen = 0;
    const errors = [];
    const queryStats = [];

    for (const topic of topics.filter((item) => item.enabled !== false)) {
      for (const query of topic.queries) {
        let start = 1;
        let pages = 0;
        let queryInserted = 0;
        let querySeen = 0;
        let hadOverlap = false;
        const identitiesInQuery = new Set();
        try {
          while (pages < this.maxPages) {
            const page = await this.sourceRouter.search({
              query,
              start,
              display: this.pageSize
            });
            const rawItems = Array.isArray(page.items) ? page.items : [];
            pages += 1;
            for (const raw of rawItems) {
              const record = normalizeRawItem(raw, {
                source: page.source,
                topicId: topic.id,
                query
              });
              if (!record || identitiesInQuery.has(record.identityKey)) continue;
              identitiesInQuery.add(record.identityKey);
              const outcome = this.db.ingestArticle(record, this.now());
              querySeen += 1;
              if (outcome.inserted) queryInserted += 1;
              else hadOverlap = true;
            }
            const nextStart = Number(page.nextStart) || (start + rawItems.length);
            if (rawItems.length === 0 || hadOverlap || nextStart <= start) break;
            start = nextStart;
          }
        } catch (error) {
          errors.push({ topicId: topic.id, query, message: error.message });
          this.logger.error?.(`[crawl] topic=${topic.id} query=${query} error=${error.message}`);
        }
        inserted += queryInserted;
        seen += querySeen;
        queryStats.push({ topicId: topic.id, query, inserted: queryInserted, seen: querySeen, pages, stoppedOnOverlap: hadOverlap });
      }
    }

    return {
      startedAt,
      finishedAt: this.now().toISOString(),
      inserted,
      seen,
      errors,
      queries: queryStats
    };
  }
}

module.exports = { Crawler, SourceRouter, normalizeRawItem };

