const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { Crawler, SourceRouter } = require('../src/crawler');

test('two fixture crawls store one article and increment the alias', async () => {
  const db = openDatabase(':memory:');
  let calls = 0;
  const source = {
    name: 'api',
    async search({ start }) {
      calls += 1;
      if (start === 1) {
        return {
          items: [{
            title: '<b>K-뷰티</b> 시장 확대',
            link: 'https://n.news.naver.com/article/001/0016439479?sid=102',
            originallink: 'https://example.com/news/1',
            description: 'K-뷰티 관련 기사',
            pubDate: 'Mon, 07 Dec 2026 11:50:00 +0900'
          }],
          rawCount: 1,
          nextStart: 2
        };
      }
      return { items: [], rawCount: 0, nextStart: 3 };
    }
  };
  const crawler = new Crawler({ db, sourceRouter: new SourceRouter([source]), maxPages: 2 });
  const topic = [{ id: 'kbeauty', name: 'K-beauty', queries: ['K뷰티'] }];
  await crawler.runCycle(topic);
  await crawler.runCycle(topic);
  assert.equal(db.countArticles(), 1);
  const item = db.listArticles({ limit: 1 }).items[0];
  assert.equal(db.getAliases(item.id)[0].hitCount, 2);
  assert.ok(calls >= 3);
});
