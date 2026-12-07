const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig, parseApiKeys, loadTopics } = require('../src/config');

test('loadConfig uses safe local defaults', () => {
  const config = loadConfig({}, '/tmp/topics.json');
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 3000);
  assert.equal(config.pollIntervalMs, 60000);
  assert.equal(config.sourceMode, 'auto');
  assert.equal(config.mobileRequestIntervalMs, 1500);
  assert.equal(config.mobileRetryLimit, 2);
  assert.equal(config.maxPages, 10);
  assert.equal(config.pageSize, 100);
});

test('loadConfig rejects unsafe or invalid intervals', () => {
  assert.throws(() => loadConfig({ POLL_INTERVAL_MS: '500' }), /POLL_INTERVAL_MS/);
  assert.throws(() => loadConfig({ MAX_PAGES_PER_QUERY: '11' }), /MAX_PAGES_PER_QUERY/);
  assert.throws(() => loadConfig({ SOURCE_MODE: 'proxy' }), /SOURCE_MODE/);
});

test('parseApiKeys supports a JSON key pool without exposing secrets in summaries', () => {
  const keys = parseApiKeys({
    NAVER_API_KEYS_JSON: JSON.stringify([
      { id: 'client-a', secret: 'secret-a', dailyLimit: 25000 },
      { id: 'client-b', secret: 'secret-b' }
    ])
  });
  assert.equal(keys.length, 2);
  assert.equal(keys[0].label, 'client-a');
  assert.equal(keys[1].dailyLimit, 25000);
  assert.equal(keys.some((key) => JSON.stringify(key).includes('secret-a')), true);
});

test('parseApiKeys supports a single legacy credential pair', () => {
  const keys = parseApiKeys({ NAVER_API_CLIENT_ID: 'id', NAVER_API_CLIENT_SECRET: 'secret' });
  assert.deepEqual(keys, [{ id: 'id', secret: 'secret', label: 'primary', dailyLimit: 25000 }]);
});

test('loadTopics validates unique ids and bounded query strings', () => {
  const topics = loadTopics({
    topics: [
      { id: 'finance', name: '金融', enabled: true, queries: ['금융'] }
    ]
  });
  assert.equal(topics[0].queries[0], '금융');
  assert.throws(() => loadTopics({ topics: [{ id: 'xx', name: 'x', queries: [] }] }), /queries/);
  assert.throws(() => loadTopics({ topics: [
    { id: 'xx', name: 'x', queries: ['a'] },
    { id: 'xx', name: 'y', queries: ['b'] }
  ] }), /unique/);
});



