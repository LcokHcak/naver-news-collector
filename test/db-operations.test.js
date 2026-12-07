const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');

test('API usage persists by client/day without exposing secrets', () => {
  const store = openDatabase(':memory:');
  assert.equal(store.getApiUsage('client-a', '2026-12-07'), 0);
  store.setApiUsage('client-a', '2026-12-07', 3);
  store.setApiUsage('client-a', '2026-12-07', 4);
  assert.equal(store.getApiUsage('client-a', '2026-12-07'), 4);
  assert.deepEqual(store.listApiUsage('2026-12-07'), [{ keyId: 'client-a', calls: 4 }]);
});

test('crawl runs record success and statistics', () => {
  const store = openDatabase(':memory:');
  const id = store.beginRun('2026-12-07T03:00:00.000Z');
  store.finishRun(id, {
    status: 'success',
    finishedAt: '2026-12-07T03:00:10.000Z',
    inserted: 2,
    seen: 10,
    errors: []
  });
  const stats = store.getStats();
  assert.equal(stats.totalArticles, 0);
  assert.equal(stats.lastRun.status, 'success');
  assert.equal(stats.lastRun.insertedCount, 2);
});
