const { setTimeout: delay } = require('node:timers/promises');
const { cleanText } = require('../normalize');

const USER_AGENTS = Object.freeze([
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
]);
const RETRYABLE_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504]);

function parseJsonArrayAt(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function extractNewsData(html) {
  const marker = '"items":[';
  let offset = 0;
  while (offset < html.length) {
    const index = html.indexOf(marker, offset);
    if (index < 0) break;
    const candidate = parseJsonArrayAt(html, index + marker.length - 1);
    if (Array.isArray(candidate) && candidate.some((item) => item && item.title && item.titleHref)) {
      const prefix = html.slice(Math.max(0, index - 300), index);
      const moreMatch = prefix.match(/"isMore":(true|false)/);
      return { items: candidate, hasMore: moreMatch ? moreMatch[1] === 'true' : true };
    }
    offset = index + marker.length;
  }
  return { items: [], hasMore: false };
}

function relativeTimeToIso(text, now) {
  if (typeof text !== 'string') return null;
  const absolute = text.trim().match(/^(\d{4})[.-]\s*(\d{1,2})[.-]\s*(\d{1,2})\.?$/);
  if (absolute) {
    const [, year, month, day] = absolute;
    const date = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00+09:00`);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (/방금\s*전/.test(text)) return now.toISOString();
  const match = text.match(/(\d+)\s*(분|시간|일|주|개월|년)\s*전/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2];
  const milliseconds = {
    '분': 60 * 1000,
    '시간': 60 * 60 * 1000,
    '일': 24 * 60 * 60 * 1000,
    '주': 7 * 24 * 60 * 60 * 1000,
    '개월': 30 * 24 * 60 * 60 * 1000,
    '년': 365 * 24 * 60 * 60 * 1000
  }[unit];
  return new Date(now.getTime() - amount * milliseconds).toISOString();
}

function parseMobileSearchHtml(html, options = {}) {
  if (typeof html !== 'string' || html.length > 8 * 1024 * 1024) {
    throw new Error('mobile search response is empty or too large');
  }
  const now = options.now || new Date();
  const extracted = extractNewsData(html);
  const rawItems = extracted.items;
  const seen = new Set();
  const items = [];
  for (const raw of rawItems) {
    const link = typeof raw.titleHref === 'string' ? raw.titleHref : '';
    if (!link || seen.has(link)) continue;
    seen.add(link);
    const subTexts = raw.sourceProfile && Array.isArray(raw.sourceProfile.subTexts)
      ? raw.sourceProfile.subTexts
      : [];
    const published = subTexts.map((part) => relativeTimeToIso(part?.text, now)).find(Boolean);
    items.push({
      title: cleanText(raw.title),
      link,
      originallink: typeof raw.contentHref === 'string' ? raw.contentHref : link,
      description: cleanText(raw.content),
      pubDate: options.day ? new Date(`${options.day}T00:00:00+09:00`).toISOString() : published || null,
      sourceName: cleanText(raw.sourceProfile && raw.sourceProfile.title)
    });
  }
  return { items, total: items.length, rawCount: rawItems.length, hasMore: extracted.hasMore };
}

function retryAfterMs(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Math.max(0, Number(text) * 1000);
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
}

function isRetryable(error) {
  return RETRYABLE_STATUS.has(error?.status)
    || error?.name === 'TimeoutError'
    || error?.name === 'AbortError'
    || /fetch failed|network|restricted|unrecognized/i.test(error?.message || '');
}

class NaverMobileSource {
  constructor({
    searchUrl,
    timeoutMs = 12000,
    fetchImpl = fetch,
    now = () => new Date(),
    retryLimit = 2,
    retryDelayMs = 1200,
    maxRetryDelayMs = 15000,
    minRequestIntervalMs = 1500,
    sleep = delay,
    random = Math.random
  }) {
    this.searchUrl = searchUrl;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.retryLimit = Math.max(0, retryLimit);
    this.retryDelayMs = Math.max(0, retryDelayMs);
    this.maxRetryDelayMs = Math.max(this.retryDelayMs, maxRetryDelayMs);
    this.minRequestIntervalMs = Math.max(0, minRequestIntervalMs);
    this.sleep = sleep;
    this.random = random;
    this.nextRequestAt = 0;
    this.requestSerial = 0;
    this.name = 'mobile';
  }

  available() { return true; }

  async waitForTurn() {
    if (!this.minRequestIntervalMs) return;
    const waitMs = Math.max(0, this.nextRequestAt - Date.now());
    if (waitMs) await this.sleep(waitMs);
    this.nextRequestAt = Date.now() + this.minRequestIntervalMs + Math.floor(this.random() * 250);
  }

  headers() {
    const userAgent = USER_AGENTS[this.requestSerial % USER_AGENTS.length];
    this.requestSerial += 1;
    return {
      'user-agent': userAgent,
      'accept-language': 'ko-KR,ko;q=0.9,en;q=0.7',
      accept: 'text/html,application/xhtml+xml',
      referer: 'https://m.naver.com/',
      'cache-control': 'no-cache',
      'sec-ch-ua-mobile': '?1',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
      'upgrade-insecure-requests': '1'
    };
  }

  async request(url, day) {
    const response = await this.fetchImpl(String(url), {
      headers: this.headers(),
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!response.ok) {
      const error = new Error(`Naver mobile search returned ${response.status}`);
      error.status = response.status;
      error.retryAfter = response.headers.get('retry-after');
      throw error;
    }
    const html = await response.text();
    const parsed = parseMobileSearchHtml(html, { now: this.now(), day });
    if (!parsed.rawCount && !/검색\s*결과가 없습니다/.test(html)) {
      if (/검색 서비스 이용이 제한되었습니다/.test(html)) {
        const error = new Error('Naver reported that search access is restricted');
        error.status = 403;
        throw error;
      }
      throw new Error('unrecognized Naver news response');
    }
    return parsed;
  }

  async search({ query, start = 1, day, sort = '1' }) {
    const url = new URL(this.searchUrl);
    url.searchParams.set('where', 'm_news');
    url.searchParams.set('ssc', 'tab.m_news.all');
    url.searchParams.set('query', query);
    url.searchParams.set('start', String(start));
    url.searchParams.set('sort', sort);
    if (day) {
      const range = day.replaceAll('-', '.');
      url.searchParams.set('pd', '3');
      url.searchParams.set('ds', range);
      url.searchParams.set('de', range);
    }

    let lastError;
    for (let attempt = 0; attempt <= this.retryLimit; attempt += 1) {
      await this.waitForTurn();
      try {
        const parsed = await this.request(url, day);
        return {
          ...parsed,
          nextStart: parsed.hasMore && parsed.items.length ? start + parsed.rawCount : null
        };
      } catch (error) {
        lastError = error;
        if (attempt >= this.retryLimit || !isRetryable(error)) throw error;
        const exponential = this.retryDelayMs * (2 ** attempt);
        const jitter = Math.floor(this.random() * Math.max(1, this.retryDelayMs / 2));
        const waitMs = Math.min(
          this.maxRetryDelayMs,
          retryAfterMs(error.retryAfter) ?? exponential + jitter
        );
        await this.sleep(waitMs);
      }
    }
    throw lastError;
  }
}

module.exports = { NaverMobileSource, parseMobileSearchHtml };