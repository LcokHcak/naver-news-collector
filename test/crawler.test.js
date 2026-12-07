const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { Crawler, SourceRouter } = require('../src/crawler');

function raw(id, overrides = {}) {
  return {
    title: `뉴스 ${id}`,
    link: `https://n.news.naver.com/article/001/${id}`,
    originallink: `https://example.com/news/${id}`,
    description: `설명 ${id}`,
    pubDate: 'Mon, 07 Dec 2026 11:50:00 +0900',
    ...overrides
  };
}

function fakeSource(pages, name = 'api') {
  return {
    name,
    calls: [],
    async search(request) {
      this.calls.push(request);
      return pages[request.start] || { items: [], total: 0, rawCount: 0, nextStart: request.start };
    }
  };
}

const topic = { id: 'kbeauty', name: 'K-beauty', enabled: true, queries: ['K뷰티'] };

test('first crawl keeps paginating until an empty page', async () => {
  const db = openDatabase(':memory:');
  const source = fakeSource({
    1: { items: [raw('1')], rawCount: 1, nextStart: 2 },
    2: { items: [raw('2')], rawCount: 1, nextStart: 3 },
    3: { items: [], rawCount: 0, nextStart: 4 }
  });
  const crawler = new Crawler({ db, sourceRouter: new SourceRouter([source]), maxPages: 10 });
  const result = await crawler.runCycle([topic]);
  assert.equal(result.inserted, 2);
  assert.equal(source.calls.length, 3);
});

test('later crawl stops after the first page containing overlap', async () => {
  const db = openDatabase(':memory:');
  const pages = {
    1: { items: [raw('1')], rawCount: 1, nextStart: 2 },
    2: { items: [], rawCount: 0, nextStart: 3 }
  };
  const source = fakeSource(pages);
  const crawler = new Crawler({ db, sourceRouter: new SourceRouter([source]), maxPages: 10 });
  await crawler.runCycle([topic]);
  pages[1] = { items: [raw('2'), raw('1')], rawCount: 2, nextStart: 3 };
  pages[3] = { items: [raw('3')], rawCount: 1, nextStart: 4 };
  source.calls.length = 0;
  const result = await crawler.runCycle([topic]);
  assert.equal(result.inserted, 1);
  assert.equal(source.calls.length, 1);
  assert.equal(db.countArticles(), 2);
});
test('duplicate results across queries are stored once with multiple aliases', async () => {
  const db = openDatabase(':memory:');
  const source = fakeSource({
    1: { items: [raw('1')], rawCount: 1, nextStart: 2 },
    2: { items: [], rawCount: 0, nextStart: 3 }
  });
  const crawler = new Crawler({ db, sourceRouter: new SourceRouter([source]), maxPages: 2, pageSize: 100 });
  const manyTopics = [{ ...topic, queries: ['K뷰티', '화장품'] }];
  await crawler.runCycle(manyTopics);
  assert.equal(db.countArticles(), 1);
  const article = db.listArticles({ limit: 1 }).items[0];
  assert.equal(db.getAliases(article.id).length, 2);
});

test('router falls back to mobile when API source fails', async () => {
  const api = { name: 'api', async search() { throw new Error('api down'); } };
  const mobile = fakeSource({ 1: { items: [raw('1')], rawCount: 1, nextStart: 2 }, 2: { items: [], rawCount: 0 } }, 'mobile');
  const router = new SourceRouter([api, mobile]);
  const result = await router.search({ query: 'K뷰티', start: 1, display: 100 });
  assert.equal(result.source, 'mobile');
});

test('one failed query does not prevent other topic queries', async () => {
  const db = openDatabase(':memory:');
  const source = {
    name: 'api',
    async search({ query, start }) {
      if (query === '실패' && start === 1) throw new Error('boom');
      if (query === '금융' && start === 1) return { items: [raw('9')], rawCount: 1, nextStart: 2 };
      return { items: [], rawCount: 0 };
    }
  };
  const crawler = new Crawler({ db, sourceRouter: new SourceRouter([source]), maxPages: 2 });
  const result = await crawler.runCycle([
    { id: 'medical-aesthetics', name: '医美', queries: ['실패'] },
    { id: 'finance', name: '金融', queries: ['금융'] }
  ]);
  assert.equal(result.inserted, 1);
  assert.equal(result.errors.length, 1);
});

