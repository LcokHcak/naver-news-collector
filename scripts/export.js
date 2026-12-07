const fs = require('node:fs');
const path = require('node:path');
const { loadDotEnv, loadConfig } = require('../src/config');
const { openDatabase } = require('../src/db');
const { toCsv, toJsonl } = require('../src/exporter');

function option(args, name, fallback) {
  const exact = `--${name}`;
  const index = args.indexOf(exact);
  if (index >= 0) return args[index + 1];
  const prefix = `${exact}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function main() {
  loadDotEnv();
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const format = option(process.argv.slice(2), 'format', 'jsonl');
  const topic = option(process.argv.slice(2), 'topic');
  const from = option(process.argv.slice(2), 'from');
  const to = option(process.argv.slice(2), 'to');
  const output = option(process.argv.slice(2), 'out');
  const max = Math.max(1, Math.min(Number(option(process.argv.slice(2), 'limit', '10000')) || 10000, 1000000));
  if (!['jsonl', 'csv'].includes(format)) throw new Error('--format must be jsonl or csv');

  const rows = [];
  let cursor;
  while (rows.length < max) {
    const limit = Math.min(200, max - rows.length);
    const page = db.listArticles({ topicId: topic, from, to, limit, cursor });
    rows.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  db.close();

  const content = format === 'csv' ? toCsv(rows) : toJsonl(rows);
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(output, content, 'utf8');
    console.log(`exported ${rows.length} rows to ${path.resolve(output)}`);
  } else {
    process.stdout.write(content);
  }
}

main();
