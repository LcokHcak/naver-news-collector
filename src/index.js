const http = require('node:http');
const { EventEmitter } = require('node:events');
const { loadDotEnv, loadConfig, loadTopics } = require('./config');
const { openDatabase } = require('./db');
const { ApiKeyPool } = require('./key-pool');
const { NaverApiHubSource } = require('./sources/naver-api-hub');
const { NaverMobileSource } = require('./sources/naver-mobile');
const { Crawler, SourceRouter } = require('./crawler');
const { Scheduler, recommendedIntervalMs } = require('./scheduler');
const { createHttpServer } = require('./http');

function log(message) { console.log(`${new Date().toISOString()} ${message}`); }

async function main() {
  loadDotEnv();
  const config = loadConfig();
  const topics = loadTopics(config.topicsFile);
  const db = openDatabase(config.dbPath);
  const events = new EventEmitter();
  const keyPool = new ApiKeyPool(config.apiKeys, { store: db });

  const apiSource = config.apiKeys.length && config.sourceMode !== 'mobile'
    ? new NaverApiHubSource({
        baseUrl: config.apiBaseUrl,
        pool: keyPool,
        timeoutMs: config.requestTimeoutMs
      })
    : null;
  const mobileSource = config.sourceMode !== 'api'
    ? new NaverMobileSource({
        searchUrl: config.mobileSearchUrl,
        timeoutMs: config.requestTimeoutMs,
        retryLimit: config.mobileRetryLimit,
        retryDelayMs: config.mobileRetryDelayMs,
        minRequestIntervalMs: config.mobileRequestIntervalMs
      })
    : null;
  const sources = config.sourceMode === 'auto'
    ? [apiSource, mobileSource]
    : config.sourceMode === 'api'
      ? [apiSource]
      : [mobileSource];
  if (!sources.some(Boolean)) {
    throw new Error('No usable news source. Configure NAVER API keys or enable mobile fallback.');
  }
  const sourceRouter = new SourceRouter(sources);
  const crawler = new Crawler({
    db,
    sourceRouter,
    maxPages: config.maxPages,
    pageSize: config.pageSize,
    logger: console
  });

  const enabledQueries = topics.filter((topic) => topic.enabled !== false).flatMap((topic) => topic.queries);
  const quota = keyPool.summary();
  const effectiveIntervalMs = recommendedIntervalMs({
    baseIntervalMs: config.pollIntervalMs,
    callsPerMinuteAtBase: Math.max(1, enabledQueries.length),
    totalLimit: quota.totalLimit
  });

  async function runCrawl() {
    const runId = db.beginRun(new Date().toISOString());
    try {
      const result = await crawler.runCycle(topics);
      const status = result.errors.length ? 'degraded' : 'success';
      db.finishRun(runId, { ...result, status });
      events.emit('crawl', result);
      log(`[crawl] inserted=${result.inserted} seen=${result.seen} errors=${result.errors.length}`);
      return result;
    } catch (error) {
      db.finishRun(runId, {
        status: 'error',
        finishedAt: new Date().toISOString(),
        inserted: 0,
        seen: 0,
        errors: [{ message: error.message }]
      });
      throw error;
    }
  }

  if (process.argv.includes('--once')) {
    const result = await runCrawl();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    db.close();
    return;
  }

  const scheduler = new Scheduler({ intervalMs: effectiveIntervalMs, run: runCrawl, logger: console });
  const handler = createHttpServer({
    db,
    topics,
    keyPool,
    scheduler,
    config,
    crawler,
    runCrawl,
    events,
    logger: console
  });
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });

  log(`listening http://${config.host}:${config.port}`);
  log(`source-mode=${config.sourceMode} api-keys=${config.apiKeys.length} interval-ms=${effectiveIntervalMs} queries=${enabledQueries.length}`);
  if (quota.totalLimit > 0) log(`api-quota-remaining=${quota.totalRemaining}/${quota.totalLimit}`);
  if (config.sourceMode !== 'mobile' && config.apiKeys.length === 0) {
    log('no API credentials configured; using mobile search fallback');
  }
  scheduler.start();

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`shutdown signal=${signal}`);
    scheduler.stop();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
  process.on('SIGINT', () => shutdown('SIGINT').finally(() => process.exit(0)));
  process.on('SIGTERM', () => shutdown('SIGTERM').finally(() => process.exit(0)));
}

main().catch((error) => {
  console.error(`${new Date().toISOString()} fatal: ${error.message}`);
  process.exitCode = 1;
});
