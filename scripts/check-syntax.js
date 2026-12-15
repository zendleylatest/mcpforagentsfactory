/** Dependency-free lint: syntax-check every JavaScript file and parse every JSON file. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const files = ['src', 'scripts', 'test'].flatMap((folder) =>
  fs.readdirSync(folder).filter((name) => name.endsWith('.js')).map((name) => path.join(folder, name)),
);
for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
for (const file of ['package.json', 'manifest.json', 'claude_desktop_config.json', '.claude-plugin/marketplace.json', 'plugin/.claude-plugin/plugin.json']) {
  JSON.parse(fs.readFileSync(file, 'utf8'));
}
console.log(`Checked ${files.length} JavaScript files.`);
