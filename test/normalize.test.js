const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canonicalizeUrl,
  naverArticleId,
  cleanText,
  parsePubDate,
  titleFingerprint
} = require('../src/normalize');

test('canonicalizeUrl removes fragments and tracking parameters while keeping identity parameters', () => {
  assert.equal(
    canonicalizeUrl('https://Example.com/news?id=7&utm_source=x&fbclid=abc#comments'),
    'https://example.com/news?id=7'
  );
});

test('naverArticleId identifies desktop and mobile Naver article links', () => {
  assert.equal(naverArticleId('https://n.news.naver.com/article/421/0009329024?sid=102'), '421/0009329024');
  assert.equal(naverArticleId('https://n.news.naver.com/mnews/article/001/0016439479'), '001/0016439479');
  assert.equal(naverArticleId('https://example.com/article/1'), null);
});

test('cleanText strips markup, decodes entities, and normalizes whitespace', () => {
  assert.equal(cleanText('<b>K</b>-뷰티&nbsp;특허 &amp; 시장'), 'K-뷰티 특허 & 시장');
  assert.equal(cleanText('&#x1F600;  &#54620;'), '😀 한');
});

test('parsePubDate returns an ISO timestamp or null', () => {
  assert.equal(parsePubDate('Thu, 11 Jun 2026 18:34:00 +0900'), '2026-06-11T09:34:00.000Z');
  assert.equal(parsePubDate('not-a-date'), null);
});

test('titleFingerprint is stable across spacing, case, and punctuation', () => {
  const a = titleFingerprint('K-뷰티, 시장   확대!');
  const b = titleFingerprint('k 뷰티 시장 확대');
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
});
