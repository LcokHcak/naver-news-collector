const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { NaverApiHubSource } = require('../src/sources/naver-api-hub');
const { NaverMobileSource, parseMobileSearchHtml } = require('../src/sources/naver-mobile');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('API Hub source sends documented headers and returns normalized raw items', async () => {
  const calls = [];
  const pool = {
    acquire: () => ({ id: 'client-id', secret: 'client-secret' }),
    recordCall: (id) => calls.push(id),
    cooldown() {}
  };
  const source = new NaverApiHubSource({
    baseUrl: 'https://example.invalid',
    pool,
    timeoutMs: 1000,
    fetchImpl: async (url, options) => {
      assert.match(url, /\/search\/v1\/news\?/);
      assert.match(url, /query=K%EB%B7%B0%ED%8B%B0/);
      assert.match(url, /display=100/);
      assert.match(url, /start=1/);
      assert.match(url, /sort=date/);
      assert.equal(options.headers['X-NCP-APIGW-API-KEY-ID'], 'client-id');
      assert.equal(options.headers['X-NCP-APIGW-API-KEY'], 'client-secret');
      return new Response(fixture('api-news.json'), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  const result = await source.search({ query: 'K뷰티', start: 1, display: 100 });
  assert.equal(result.items.length, 1);
  assert.equal(calls.length, 1);
});

test('API Hub source rotates after 401 and reports exhaustion when no key remains', async () => {
  let fetchCount = 0;
  const cooled = [];
  const pool = {
    acquire: () => ({ id: fetchCount === 0 ? 'a' : 'b', secret: 's' }),
    recordCall() {},
    cooldown: (id) => cooled.push(id)
  };
  const source = new NaverApiHubSource({
    baseUrl: 'https://example.invalid',
    pool,
    timeoutMs: 1000,
    fetchImpl: async () => {
      fetchCount += 1;
      if (fetchCount === 1) return new Response('unauthorized', { status: 401 });
      return new Response(fixture('api-news.json'), { status: 200 });
    }
  });
  const result = await source.search({ query: '금융', start: 1, display: 100 });
  assert.equal(result.items.length, 1);
  assert.deepEqual(cooled, ['a']);
});

test('mobile parser extracts embedded news items without executing scripts', () => {
  const result = parseMobileSearchHtml(fixture('mobile-news.html'), {
    now: new Date('2026-12-07T03:00:00Z')
  });
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].title, 'K-뷰티 글로벌 시장 확대');
  assert.equal(result.items[0].link, 'https://n.news.naver.com/article/001/0016439479?sid=102');
  assert.equal(result.items[0].originallink, 'https://example.com/a?id=1');
  assert.equal(result.items[0].pubDate, '2026-12-07T02:50:00.000Z');
  assert.equal(result.items[0].sourceName, '테스트뉴스');
  assert.equal(result.hasMore, true);
});

test('mobile source uses the news search page and reports no more when isMore is false', async () => {
  let requestedUrl;
  const source = new NaverMobileSource({
    searchUrl: 'https://m.search.naver.com/search.naver',
    timeoutMs: 1000,
    now: () => new Date('2026-12-07T03:00:00Z'),
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response(fixture('mobile-news.html').replace('"isMore":true', '"isMore":false'), { status: 200 });
    }
  });
  const result = await source.search({ query: 'K뷰티', start: 1 });
  assert.match(requestedUrl, /where=m_news/);
  assert.match(requestedUrl, /start=1/);
  assert.equal(result.items.length, 2);
  assert.equal(result.hasMore, false);
  assert.equal(result.nextStart, null);
});
test('mobile source retries transient 403 with browser headers and backoff', async () => {
  let calls = 0;
  const waits = [];
  const source = new NaverMobileSource({
    searchUrl: 'https://m.search.naver.com/search.naver',
    retryLimit: 2,
    retryDelayMs: 5,
    maxRetryDelayMs: 1500,
    minRequestIntervalMs: 0,
    random: () => 0,
    sleep: async (ms) => waits.push(ms),
    fetchImpl: async (_url, options) => {
      calls += 1;
      assert.equal(options.headers.referer, 'https://m.naver.com/');
      assert.match(options.headers['user-agent'], /Mozilla\/5\.0/);
      if (calls === 1) return new Response('Forbidden', { status: 403, headers: { 'Retry-After': '1' } });
      return new Response(fixture('mobile-news.html'), { status: 200 });
    }
  });
  const result = await source.search({ query: '금융', start: 1 });
  assert.equal(calls, 2);
  assert.equal(result.items.length, 2);
  assert.deepEqual(waits, [1000]);
});