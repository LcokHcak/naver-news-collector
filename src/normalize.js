const crypto = require('node:crypto');

const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'dclid', 'msclkid', 'igshid', 'spm', 'ref', 'source'
]);

function canonicalizeUrl(input, base) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 4096) return null;
  let url;
  try {
    url = base ? new URL(input, base) : new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  const entries = [...url.searchParams.entries()]
    .filter(([key]) => !(key.startsWith('utm_') || TRACKING_PARAMS.has(key)))
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  url.search = '';
  for (const [key, value] of entries) url.searchParams.append(key, value);
  return url.toString();
}

function naverArticleId(input) {
  if (typeof input !== 'string') return null;
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.hostname !== 'n.news.naver.com') return null;
  const match = url.pathname.match(/\/(?:mnews\/)?article\/([^/]+)\/(\d{1,30})(?:\/|$)/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1].toLowerCase() === 'x';
      const value = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (Number.isInteger(value) && value >= 0 && value <= 0x10ffff) {
        try { return String.fromCodePoint(value); } catch { return whole; }
      }
      return whole;
    }
    return named[entity.toLowerCase()] ?? whole;
  });
}

function cleanText(input) {
  if (typeof input !== 'string') return '';
  return decodeEntities(input.slice(0, 20000).replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePubDate(input) {
  if (typeof input !== 'string' || input.length > 100) return null;
  const time = Date.parse(input);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function titleFingerprint(title) {
  const normalized = String(title || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

module.exports = { canonicalizeUrl, naverArticleId, cleanText, parsePubDate, titleFingerprint };

