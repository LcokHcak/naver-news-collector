const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const roots = ['src', 'scripts', 'test'];
let checked = 0;
for (const root of roots) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const file = path.join(entry.parentPath || entry.path, entry.name);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      process.stderr.write(result.stderr);
      process.exit(result.status || 1);
    }
    checked += 1;
  }
}
JSON.parse(fs.readFileSync('config/topics.json', 'utf8'));
console.log(`checked ${checked} JavaScript files and topics.json`);
