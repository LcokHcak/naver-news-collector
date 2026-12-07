const test = require('node:test');
const assert = require('node:assert/strict');
const { toCsv, toJsonl } = require('../src/exporter');

test('CSV export escapes commas, quotes, and CRLF safely', () => {
  const csv = toCsv([{ id: 1, title: 'a,b "quoted"', description: 'line1\r\nline2' }]);
  assert.match(csv, /"a,b ""quoted"""/);
  assert.match(csv, /"line1\r\nline2"/);
});

test('JSONL export emits one parsed object per line', () => {
  const output = toJsonl([{ id: 1 }, { id: 2 }]);
  const lines = output.trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines, [{ id: 1 }, { id: 2 }]);
});
