const fs = require('node:fs');
const path = require('node:path');

const SOURCE_MODES = new Set(['auto', 'api', 'mobile']);

function readInteger(env, name, fallback, { min, max }) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseApiKeys(env = process.env) {
  const defaultLimit = readInteger(env, 'API_DAILY_LIMIT_PER_KEY', 25000, { min: 1, max: 25000 });
  const rawPool = env.NAVER_API_KEYS_JSON;
  if (rawPool && rawPool.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(rawPool);
    } catch {
      throw new Error('NAVER_API_KEYS_JSON must be valid JSON');
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('NAVER_API_KEYS_JSON must be a non-empty array');
    }
    return parsed.map((entry, index) => {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) {
        throw new Error(`NAVER_API_KEYS_JSON[${index}].id is required`);
      }
      if (typeof entry.secret !== 'string' || !entry.secret.trim()) {
        throw new Error(`NAVER_API_KEYS_JSON[${index}].secret is required`);
      }
      const dailyLimit = entry.dailyLimit === undefined
        ? defaultLimit
        : Number(entry.dailyLimit);
      if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 25000) {
        throw new Error(`NAVER_API_KEYS_JSON[${index}].dailyLimit must be 1..25000`);
      }
      return {
        id: entry.id.trim(),
        secret: entry.secret,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.id.trim(),
        dailyLimit
      };
    });
  }

  const id = env.NAVER_API_CLIENT_ID;
  const secret = env.NAVER_API_CLIENT_SECRET;
  if (!id && !secret) return [];
  if (!id || !secret) {
    throw new Error('NAVER_API_CLIENT_ID and NAVER_API_CLIENT_SECRET must be set together');
  }
  return [{ id, secret, label: 'primary', dailyLimit: defaultLimit }];
}

function loadConfig(env = process.env, topicsFile = path.resolve('config/topics.json')) {
  const sourceMode = env.SOURCE_MODE || 'auto';
  if (!SOURCE_MODES.has(sourceMode)) {
    throw new Error('SOURCE_MODE must be auto, api, or mobile');
  }
  const config = {
    host: env.HOST || '127.0.0.1',
    port: readInteger(env, 'PORT', 3000, { min: 1, max: 65535 }),
    dbPath: path.resolve(env.DB_PATH || 'data/naver-news.sqlite'),
    topicsFile: path.resolve(topicsFile),
    pollIntervalMs: readInteger(env, 'POLL_INTERVAL_MS', 60000, { min: 15000, max: 3600000 }),
    maxPages: readInteger(env, 'MAX_PAGES_PER_QUERY', 10, { min: 1, max: 10 }),
    pageSize: readInteger(env, 'PAGE_SIZE', 100, { min: 1, max: 100 }),
    requestTimeoutMs: readInteger(env, 'REQUEST_TIMEOUT_MS', 12000, { min: 1000, max: 60000 }),
    mobileRequestIntervalMs: readInteger(env, 'MOBILE_REQUEST_INTERVAL_MS', 1500, { min: 0, max: 60000 }),
    mobileRetryLimit: readInteger(env, 'MOBILE_RETRY_LIMIT', 2, { min: 0, max: 5 }),
    mobileRetryDelayMs: readInteger(env, 'MOBILE_RETRY_DELAY_MS', 1200, { min: 0, max: 30000 }),
    sourceMode,
    adminToken: env.ADMIN_TOKEN || '',
    mobileSearchUrl: env.MOBILE_SEARCH_URL || 'https://m.search.naver.com/search.naver',
    apiBaseUrl: env.NAVER_API_BASE_URL || 'https://naverapihub.apigw.ntruss.com',
    apiKeys: parseApiKeys(env)
  };
  return config;
}

function loadTopics(input) {
  const data = typeof input === 'string'
    ? JSON.parse(fs.readFileSync(input, 'utf8'))
    : input;
  if (!data || !Array.isArray(data.topics) || data.topics.length === 0) {
    throw new Error('topics config must contain a non-empty topics array');
  }
  const ids = new Set();
  return data.topics.map((topic, index) => {
    if (!topic || typeof topic.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(topic.id)) {
      throw new Error(`topics[${index}].id must be 2..49 lowercase URL-safe characters`);
    }
    if (ids.has(topic.id)) throw new Error(`topic id must be unique: ${topic.id}`);
    ids.add(topic.id);
    if (typeof topic.name !== 'string' || !topic.name.trim()) {
      throw new Error(`topics[${index}].name is required`);
    }
    if (!Array.isArray(topic.queries) || topic.queries.length === 0) {
      throw new Error(`topics[${index}].queries must be a non-empty array`);
    }
    const queries = topic.queries.map((query) => {
      if (typeof query !== 'string' || !query.trim() || query.length > 100) {
        throw new Error(`topics[${index}].queries contains an invalid query`);
      }
      return query.trim();
    });
    return { id: topic.id, name: topic.name.trim(), enabled: topic.enabled !== false, queries };
  });
}

function loadDotEnv(file = '.env', env = process.env) {
  if (!fs.existsSync(file)) return env;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const pos = trimmed.indexOf('=');
    if (pos < 1) continue;
    const key = trimmed.slice(0, pos).trim();
    let value = trimmed.slice(pos + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (env[key] === undefined) env[key] = value;
  }
  return env;
}

module.exports = { loadConfig, parseApiKeys, loadTopics, loadDotEnv };
