const crypto = require('node:crypto');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function secureEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function parseLimit(value) {
  if (value === null) return 50;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 200) throw new Error('limit must be 1..200');
  return number;
}

function validDate(value, field) {
  if (!value) return undefined;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(`${field} must be a valid date-time`);
  return new Date(time).toISOString();
}

function dashboardHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Naver News Collector</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f5f6f8;color:#19202a}header{background:#0b57d0;color:white;padding:18px 24px}h1{font-size:20px;margin:0}main{max-width:1180px;margin:20px auto;padding:0 16px}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.card{background:white;border:1px solid #dfe3e8;border-radius:12px;padding:16px}.value{font-size:28px;font-weight:700;margin-top:8px}.toolbar{display:flex;gap:8px;margin:18px 0}input,select,button{padding:9px 11px;border:1px solid #c7ccd4;border-radius:8px;background:white}button{background:#0b57d0;color:white;cursor:pointer}.article{background:white;border:1px solid #dfe3e8;border-radius:12px;padding:14px 16px;margin-bottom:10px}.meta{color:#667085;font-size:13px}.title{font-size:17px;font-weight:650;margin:6px 0}.desc{line-height:1.5}.badge{display:inline-block;background:#eef4ff;color:#174ea6;border-radius:999px;padding:2px 8px;margin-right:6px;font-size:12px}#status{color:#667085;margin-left:8px}
</style></head><body><header><h1>Naver News Collector</h1></header><main>
<div class="cards"><div class="card">已收录<div class="value" id="total">-</div></div><div class="card">API 剩余额度<div class="value" id="quota">-</div></div><div class="card">最近运行<div class="value" id="run">-</div></div><div class="card">当前来源<div class="value" id="source">-</div></div></div>
<div class="toolbar"><input id="q" placeholder="标题/摘要搜索"><select id="topic"><option value="">全部板块</option></select><button id="search">查询</button><span id="status"></span></div><section id="articles"></section>
</main><script>
const $=id=>document.getElementById(id); let cursor=null;
async function stats(){const r=await fetch('/api/v1/stats');const s=await r.json();$('total').textContent=s.stats.totalArticles;$('quota').textContent=s.api.totalRemaining;$('run').textContent=s.stats.lastRun?s.stats.lastRun.status:'never';$('source').textContent=s.sourceMode;const t=$('topic');if(!t.dataset.loaded){for(const topic of s.topics){const o=document.createElement('option');o.value=topic.id;o.textContent=topic.name;t.append(o)}t.dataset.loaded='1'}}
function articleNode(a){const el=document.createElement('article');el.className='article';const meta=document.createElement('div');meta.className='meta';meta.textContent=[a.publishedAt,a.publisherHost].filter(Boolean).join(' · ');const title=document.createElement('a');title.className='title';title.href=a.url;title.target='_blank';title.rel='noopener';title.textContent=a.title;const desc=document.createElement('div');desc.className='desc';desc.textContent=a.description||'';const topics=document.createElement('div');topics.className='meta';for(const tp of a.topics){const b=document.createElement('span');b.className='badge';b.textContent=tp;topics.append(b)}el.append(meta,title,desc,topics);return el}
async function load(reset=false){if(reset){cursor=null;$('articles').replaceChildren()}$('status').textContent='加载中…';const p=new URLSearchParams({limit:'30'});if($('q').value)p.set('q',$('q').value);if($('topic').value)p.set('topic',$('topic').value);if(cursor)p.set('cursor',cursor);const r=await fetch('/api/v1/articles?'+p);const j=await r.json();for(const a of j.data)$('articles').append(articleNode(a));cursor=j.page.nextCursor;$('status').textContent=j.page.hasMore?'可继续加载':'已到末页'}
$('search').onclick=()=>load(true);$('topic').onchange=()=>load(true);stats();load(true);setInterval(stats,15000);
</script></body></html>`;
}

function createHttpServer({ db, topics, keyPool, scheduler, config, crawler, runCrawl: injectedRunCrawl, events, logger = console }) {
  const topicMap = new Map(topics.map((topic) => [topic.id, topic]));
  const defaultRunCrawl = async () => {
    if (!crawler) throw new Error('crawler unavailable');
    const runId = typeof db.beginRun === 'function' ? db.beginRun(new Date().toISOString()) : null;
    try {
      const result = await crawler.runCycle(topics);
      if (runId && typeof db.finishRun === 'function') {
        const status = result.errors && result.errors.length ? 'degraded' : 'success';
        db.finishRun(runId, { ...result, status });
      }
      events?.emit?.('crawl', result);
      return result;
    } catch (error) {
      if (runId && typeof db.finishRun === 'function') {
        db.finishRun(runId, { status: 'error', inserted: 0, seen: 0, errors: [{ message: error.message }] });
      }
      throw error;
    }
  };

  const runCrawl = injectedRunCrawl || defaultRunCrawl;

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/') {
        const body = dashboardHtml();
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(body)
        });
        res.end(body);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/healthz') {
        const stats = db.getStats ? db.getStats() : { totalArticles: db.countArticles() };
        return sendJson(res, 200, { status: 'ok', articles: stats.totalArticles, lastRun: stats.lastRun || null });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/stats') {
        return sendJson(res, 200, {
          stats: db.getStats(),
          api: keyPool.summary(),
          scheduler: scheduler.status(),
          sourceMode: config.sourceMode,
          pollIntervalMs: config.pollIntervalMs,
          topics
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/topics') {
        return sendJson(res, 200, { data: topics });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/articles') {
        let limit;
        try { limit = parseLimit(url.searchParams.get('limit')); }
        catch (error) { return sendJson(res, 400, { error: { code: 'invalid_request', message: error.message } }); }
        const topic = url.searchParams.get('topic') || undefined;
        if (topic && !topicMap.has(topic)) {
          return sendJson(res, 400, { error: { code: 'invalid_request', message: 'unknown topic' } });
        }
        let from;
        let to;
        try { from = validDate(url.searchParams.get('from'), 'from'); to = validDate(url.searchParams.get('to'), 'to'); }
        catch (error) { return sendJson(res, 400, { error: { code: 'invalid_request', message: error.message } }); }
        const result = db.listArticles({
          topicId: topic,
          q: url.searchParams.get('q') || undefined,
          from,
          to,
          limit,
          cursor: url.searchParams.get('cursor') || undefined
        });
        return sendJson(res, 200, {
          data: result.items,
          page: { limit, nextCursor: result.nextCursor, hasMore: Boolean(result.nextCursor) }
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/stream') {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive'
        });
        res.write('event: connected\ndata: {"ok":true}\n\n');
        const onCrawl = (summary) => res.write(`event: crawl\ndata: ${JSON.stringify(summary)}\n\n`);
        events?.on?.('crawl', onCrawl);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
        heartbeat.unref?.();
        req.on('close', () => { clearInterval(heartbeat); events?.off?.('crawl', onCrawl); });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/admin/crawl') {
        if (config.adminToken) {
          const auth = req.headers.authorization || '';
          const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : '';
          if (!secureEqual(supplied, config.adminToken)) {
            return sendJson(res, 401, { error: { code: 'unauthorized', message: 'invalid admin token' } });
          }
        }
        runCrawl().catch((error) => logger.error?.(`[admin-crawl] ${error.message}`));
        return sendJson(res, 202, { accepted: true });
      }
      return sendJson(res, 404, { error: { code: 'not_found', message: 'route not found' } });
    } catch (error) {
      logger.error?.(`[http] ${error.message}`);
      return sendJson(res, 500, { error: { code: 'internal_error', message: 'internal server error' } });
    }
  };
}

module.exports = { createHttpServer };

