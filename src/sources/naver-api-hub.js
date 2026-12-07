class SourceError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'SourceError';
    this.code = options.code || 'SOURCE_ERROR';
    this.status = options.status || null;
    this.retryAfterMs = options.retryAfterMs || null;
  }
}

class NaverApiHubSource {
  constructor({ baseUrl, pool, timeoutMs = 12000, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.pool = pool;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    this.name = 'api';
  }

  available() { return Boolean(this.pool.acquire()); }

  async search({ query, start = 1, display = 100 }) {
    const tried = new Set();
    let lastError = null;
    while (true) {
      const key = this.pool.acquire();
      if (!key || tried.has(key.id)) {
        throw lastError || new SourceError('No API keys have remaining quota', { code: 'NO_API_KEY' });
      }
      tried.add(key.id);
      const url = new URL('/search/v1/news', this.baseUrl);
      url.searchParams.set('query', query);
      url.searchParams.set('display', String(display));
      url.searchParams.set('start', String(start));
      url.searchParams.set('sort', 'date');
      url.searchParams.set('format', 'json');

      let response;
      try {
        response = await this.fetchImpl(String(url), {
          headers: {
            'X-NCP-APIGW-API-KEY-ID': key.id,
            'X-NCP-APIGW-API-KEY': key.secret,
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(this.timeoutMs)
        });
      } catch (error) {
        lastError = new SourceError(`Naver API request failed: ${error.name}`, { code: 'NETWORK_ERROR' });
        continue;
      }
      this.pool.recordCall(key.id);

      if (response.status === 401 || response.status === 403) {
        this.pool.cooldown(key.id, 5 * 60 * 1000);
        lastError = new SourceError(`Naver API authorization failed (${response.status})`, {
          code: 'AUTH_ERROR',
          status: response.status
        });
        continue;
      }
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60 * 1000;
        this.pool.cooldown(key.id, retryAfterMs);
        lastError = new SourceError('Naver API quota/rate limit reached', {
          code: 'RATE_LIMIT',
          status: 429,
          retryAfterMs
        });
        continue;
      }
      if (!response.ok) {
        const body = (await response.text()).slice(0, 500);
        throw new SourceError(`Naver API returned ${response.status}: ${body}`, {
          code: 'HTTP_ERROR',
          status: response.status
        });
      }
      let data;
      try {
        data = await response.json();
      } catch {
        throw new SourceError('Naver API returned invalid JSON', { code: 'PARSE_ERROR' });
      }
      if (!data || !Array.isArray(data.items)) {
        throw new SourceError('Naver API response is missing items[]', { code: 'PARSE_ERROR' });
      }
      return {
        items: data.items,
        total: Number(data.total) || data.items.length,
        rawCount: data.items.length
      };
    }
  }
}

module.exports = { NaverApiHubSource, SourceError };


