const test = require('node:test');
const assert = require('node:assert/strict');
const { ApiKeyPool, seoulDay } = require('../src/key-pool');
const { openDatabase } = require('../src/db');

test('seoulDay uses Asia/Seoul calendar boundaries', () => {
  assert.equal(seoulDay(new Date('2026-12-06T15:00:00Z')), '2026-12-07');
  assert.equal(seoulDay(new Date('2026-12-06T14:59:59Z')), '2026-12-06');
});

test('pool chooses the least-used available key and aggregates remaining budget', () => {
  const pool = new ApiKeyPool([
    { id: 'a', secret: 's-a', label: 'A', dailyLimit: 10 },
    { id: 'b', secret: 's-b', label: 'B', dailyLimit: 20 }
  ], { now: () => new Date('2026-12-07T03:00:00Z') });
  pool.recordCall('a');
  pool.recordCall('a');
  assert.equal(pool.acquire().id, 'b');
  assert.equal(pool.summary().totalLimit, 30);
  assert.equal(pool.summary().totalRemaining, 28);
});

test('cooldown and exhaustion skip a key', () => {
  const now = new Date('2026-12-07T03:00:00Z');
  const pool = new ApiKeyPool([
    { id: 'a', secret: 's-a', dailyLimit: 2 },
    { id: 'b', secret: 's-b', dailyLimit: 2 }
  ], { now: () => now });
  pool.recordCall('a');
  pool.recordCall('a');
  assert.equal(pool.acquire().id, 'b');
  pool.cooldown('b', 60000);
  assert.equal(pool.acquire(), null);
});

test('summary never includes secrets', () => {
  const pool = new ApiKeyPool([{ id: 'a', secret: 'super-secret', label: 'A', dailyLimit: 10 }]);
  const summary = pool.summary();
  assert.equal(JSON.stringify(summary).includes('super-secret'), false);
});

test('usage is restored and persisted through the database store', () => {
  const store = openDatabase(':memory:');
  const now = () => new Date('2026-12-07T03:00:00Z');
  const first = new ApiKeyPool([{ id: 'a', secret: 's', dailyLimit: 10 }], { now, store });
  first.recordCall('a');
  const second = new ApiKeyPool([{ id: 'a', secret: 's', dailyLimit: 10 }], { now, store });
  assert.equal(second.callsFor('a'), 1);
  assert.equal(store.getApiUsage('a', '2026-12-07'), 1);
});
