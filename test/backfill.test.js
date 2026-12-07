const test = require('node:test');
const assert = require('node:assert/strict');
const { NaverMobileSource } = require('../src/sources/naver-mobile');
const { openDatabase } = require('../src/db');
const { normalizeRawItem } = require('../src/crawler');

test('daily search sends a single-day filter and preserves that day for relative dates', async () => {
  const item = { title: 'News', titleHref: 'https://example.com/news', sourceProfile: { subTexts: [{ text: '3주 전' }] } };
  const source = new NaverMobileSource({
    searchUrl: 'https://m.search.naver.com/search.naver',
    fetchImpl: async (url) => {
      const params = new URL(url).searchParams;
      assert.equal(params.get('pd'), '3');
      assert.equal(params.get('ds'), '2026.11.10');
      assert.equal(params.get('de'), '2026.11.10');
      assert.equal(params.get('sort'), '0');
      return new Response(`<script>{"isMore":false,"items":${JSON.stringify([item])}}</script>`);
    }
  });
  const page = await source.search({ query: '금융', day: '2026-11-10', sort: '0' });
  assert.equal(page.items[0].pubDate, '2026-11-09T15:00:00.000Z');
});

test('daily search rejects unknown markup and distinguishes confirmed empty results', async () => {
  let body = '<html>unexpected response</html>';
  const source = new NaverMobileSource({
    searchUrl: 'https://m.search.naver.com/search.naver',
    retryLimit: 0,
    minRequestIntervalMs: 0,
    fetchImpl: async () => new Response(body)
  });
  const query = { query: '금융', day: '2026-11-10' };
  await assert.rejects(() => source.search(query), /unrecognized/);
  body = '<p>검색결과가 없습니다.</p>';
  assert.deepEqual((await source.search(query)).items, []);
});

test('daily search exposes a refusal and its retry window to the backfill', async () => {
  let response = new Response('Forbidden', { status: 403, headers: { 'Retry-After': '120' } });
  const source = new NaverMobileSource({
    searchUrl: 'https://m.search.naver.com/search.naver',
    retryLimit: 0,
    minRequestIntervalMs: 0,
    fetchImpl: async () => response
  });
  const query = { query: '금융', day: '2026-11-11' };
  await assert.rejects(() => source.search(query), { status: 403, retryAfter: '120' });
  response = new Response('<p>네이버 검색 서비스 이용이 제한되었습니다.</p>');
  await assert.rejects(() => source.search(query), { status: 403 });
});

test('a backfill page is atomic and matches publisher URLs across sources', () => {
  const db = openDatabase(':memory:');
  try {
    const originallink = 'https://example.com/news/123';
    const first = normalizeRawItem({ title: 'News', originallink }, { source: 'mobile', topicId: 'finance', query: '금융' });
    const second = normalizeRawItem({ title: 'News', originallink, link: 'https://n.news.naver.com/article/001/0000000123' },
      { source: 'mobile-backfill', topicId: 'finance', query: '은행' });
    assert.throws(() => db.ingestArticles([first, null]), /missing required fields/);
    assert.equal(db.countArticles(), 0);
    assert.equal(db.ingestArticles([first, second]), 1);
    assert.equal(db.countArticles(), 1);
    assert.equal(db.getAliases(db.listArticles().items[0].id).length, 2);
  } finally {
    db.close();
  }
});
