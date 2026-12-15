/**
 * Build dist/<name>-<version>.mcpb from a clean staging folder that contains
 * only the runtime files and production dependencies.
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const stage = path.join(root, 'build');
const dist = path.join(root, 'dist');
const cli = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');

const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pkg = read('package.json');
if (read('manifest.json').version !== pkg.version) {
  throw new Error('manifest.json and package.json versions differ.');
}

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
fs.mkdirSync(dist, { recursive: true });

const files = ['src', 'prompts', 'manifest.json', 'package.json', 'package-lock.json', 'README.md', 'LICENSE'];
for (const file of files) {
  fs.cpSync(path.join(root, file), path.join(stage, file), { recursive: true });
}

execSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: stage, stdio: 'inherit' });

const output = path.join(dist, `${pkg.name}-${pkg.version}.mcpb`);
execFileSync(process.execPath, [cli, 'validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'pack', stage, output], { stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });
console.log(`\nCreated ${output}`);
