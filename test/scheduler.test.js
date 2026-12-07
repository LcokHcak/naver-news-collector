const test = require('node:test');
const assert = require('node:assert/strict');
const { Scheduler, recommendedIntervalMs } = require('../src/scheduler');

test('scheduler does not overlap cycles', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const scheduler = new Scheduler({
    intervalMs: 1000,
    run: async () => { calls += 1; await gate; return { inserted: 0 }; }
  });
  const first = scheduler.runNow();
  const second = await scheduler.runNow();
  assert.equal(second.skipped, true);
  release();
  await first;
  assert.equal(calls, 1);
});

test('recommended interval splits across keys and slows down near quota', () => {
  assert.equal(recommendedIntervalMs({ baseIntervalMs: 60000, callsPerMinuteAtBase: 14, totalLimit: 50000 }), 30000);
  assert.equal(recommendedIntervalMs({ baseIntervalMs: 60000, callsPerMinuteAtBase: 14, totalLimit: 25000 }), 60000);
  const slow = recommendedIntervalMs({ baseIntervalMs: 60000, callsPerMinuteAtBase: 14, totalLimit: 15000 });
  assert.ok(slow > 60000 && slow <= 300000);
  assert.equal(recommendedIntervalMs({ baseIntervalMs: 60000, callsPerMinuteAtBase: 14, totalLimit: 0 }), 60000);
});
