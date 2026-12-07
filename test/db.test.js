const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');

function db() { return openDatabase(':memory:'); }
function article(overrides = {}) {
  return {
    identityKey: 'naver:421/0009329024',
    naverArticleId: '421/0009329024',
    canonicalUrl: 'https://n.news.naver.com/article/421/0009329024',
    originalUrl: 'https://example.com/news/9329024',
    title: 'K-뷰티 특허 세계 1위',
    titleFingerprint: 'a'.repeat(64),
    description: '설명',
    publisherHost: 'example.com',
    publishedAt: '2026-12-07T03:00:00.000Z',
    source: 'api',
    topicId: 'kbeauty',
    query: 'K뷰티',
    ...overrides
  };
}

test('first insert returns inserted=true and repeated identity is idempotent', () => {
  const store = db();
  const first = store.ingestArticle(article());
  assert.equal(first.inserted, true);
  const second = store.ingestArticle(article({ query: 'K-beauty' }));
  assert.equal(second.inserted, false);
  assert.equal(second.articleId, first.articleId);
  assert.equal(store.countArticles(), 1);
});

test('aliases accumulate hits across queries and topics', () => {
  const store = db();
  const row = store.ingestArticle(article());
  store.ingestArticle(article({ query: 'K-beauty' }));
  store.ingestArticle(article({ topicId: 'medical-aesthetics', query: '피부과' }));
  const aliases = store.getAliases(row.articleId);
  assert.equal(aliases.length, 3);
  assert.equal(aliases.find((x) => x.query === 'K뷰티').hitCount, 1);
  assert.equal(store.countArticles({ topicId: 'kbeauty' }), 1);
});

test('listArticles supports topic, date, text filters, and cursor pagination', () => {
  const store = db();
  for (let i = 1; i <= 3; i += 1) {
    store.ingestArticle(article({
      identityKey: `naver:421/${i}`,
      naverArticleId: `421/${i}`,
      canonicalUrl: `https://n.news.naver.com/article/421/${i}`,
      title: `뉴스 ${i}`,
      publishedAt: `2026-12-0${i}T00:00:00.000Z`
    }));
  }
  const page1 = store.listArticles({ topicId: 'kbeauty', limit: 2 });
  assert.equal(page1.items.length, 2);
  assert.ok(page1.nextCursor);
  const page2 = store.listArticles({ topicId: 'kbeauty', limit: 2, cursor: page1.nextCursor });
  assert.equal(page2.items.length, 1);
  assert.equal(store.listArticles({ topicId: 'kbeauty', q: '뉴스 2', limit: 10 }).items.length, 1);
  assert.equal(store.listArticles({ topicId: 'kbeauty', from: '2026-12-02T00:00:00Z', limit: 10 }).items.length, 2);
});

test('query text is parameterized rather than concatenated', () => {
  const store = db();
  store.ingestArticle(article({ title: "O'Reilly 금융" }));
  assert.equal(store.listArticles({ q: "' OR 1=1 --", limit: 10 }).items.length, 0);
  assert.equal(store.listArticles({ q: "O'Reilly", limit: 10 }).items.length, 1);
});
