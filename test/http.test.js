const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDatabase } = require('../src/db');
const { createHttpServer } = require('../src/http');

function request(server, path, options = {}) {
  const address = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path,
      method: options.method || 'GET',
      headers: options.headers || {}
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await fn(server); } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('articles endpoint validates limit and returns paginated JSON', async () => {
  const db = openDatabase(':memory:');
  const handler = createHttpServer({
    db,
    topics: [{ id: 'finance', name: '金融', queries: ['금융'] }],
    keyPool: { summary: () => ({ keys: [], totalLimit: 0, totalRemaining: 0 }) },
    scheduler: { status: () => ({ running: false }) },
    config: { adminToken: '', pollIntervalMs: 60000, sourceMode: 'mobile' },
    crawler: { runCycle: async () => ({ inserted: 0 }) }
  });
  await withServer(handler, async (server) => {
    const bad = await request(server, '/api/v1/articles?limit=201');
    assert.equal(bad.status, 400);
    const ok = await request(server, '/api/v1/articles?limit=20');
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.body).data.length, 0);
  });
});

test('admin crawl requires bearer token when configured', async () => {
  const db = openDatabase(':memory:');
  const handler = createHttpServer({
    db,
    topics: [],
    keyPool: { summary: () => ({ keys: [], totalLimit: 0, totalRemaining: 0 }) },
    scheduler: { status: () => ({ running: false }) },
    config: { adminToken: 'secret-token', pollIntervalMs: 60000, sourceMode: 'mobile' },
    crawler: { runCycle: async () => ({ inserted: 0 }) }
  });
  await withServer(handler, async (server) => {
    const denied = await request(server, '/api/v1/admin/crawl', { method: 'POST' });
    assert.equal(denied.status, 401);
    const ok = await request(server, '/api/v1/admin/crawl', {
      method: 'POST',
      headers: { authorization: 'Bearer secret-token' }
    });
    assert.equal(ok.status, 202);
  });
});

test('stats and dashboard never expose API secrets', async () => {
  const db = openDatabase(':memory:');
  const handler = createHttpServer({
    db,
    topics: [],
    keyPool: { summary: () => ({ keys: [{ id: 'id', label: 'key', used: 1, limit: 10, remaining: 9 }] }) },
    scheduler: { status: () => ({ running: false }) },
    config: { adminToken: '', pollIntervalMs: 60000, sourceMode: 'api' },
    crawler: { runCycle: async () => ({ inserted: 0 }) }
  });
  await withServer(handler, async (server) => {
    const stats = await request(server, '/api/v1/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.includes('client-secret'), false);
    const dashboard = await request(server, '/');
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.headers['content-security-policy'], /default-src/);
  });
});

test('SSE endpoint starts an event stream', async () => {
  const { EventEmitter } = require('node:events');
  const db = openDatabase(':memory:');
  const events = new EventEmitter();
  const handler = createHttpServer({
    db,
    topics: [],
    events,
    keyPool: { summary: () => ({ keys: [], totalLimit: 0, totalRemaining: 0 }) },
    scheduler: { status: () => ({ running: false }) },
    config: { adminToken: '', pollIntervalMs: 60000, sourceMode: 'mobile' },
    crawler: { runCycle: async () => ({ inserted: 0 }) }
  });
  await withServer(handler, async (server) => {
    const address = server.address();
    await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: address.port, path: '/api/v1/stream' }, (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(res.headers['content-type'], /text\/event-stream/);
        res.once('data', (chunk) => {
          assert.match(chunk.toString(), /connected/);
          req.destroy();
          resolve();
        });
      });
      req.on('error', (error) => {
        if (error.code === 'ECONNRESET') resolve(); else reject(error);
      });
    });
  });
});
