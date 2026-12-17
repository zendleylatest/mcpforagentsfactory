/**
 * Detects and runs the project's real build, lint and test commands.
 *
 * Commands come from the server's environment or from the project's own
 * manifest. The model can choose which checks run, never what they execute.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, redact } from './config.js';
import { run } from './exec.js';

export const CHECK_NAMES = ['build', 'lint', 'test'];
const OUTPUT_TAIL = 6000;
const NPM_PLACEHOLDER = /no test specified/;

const exists = (root, file) => fs.access(path.join(root, file)).then(() => true, () => false);

async function packageJson(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`package.json is not valid: ${error.message}`);
  }
}

async function packageManager(root) {
  if (await exists(root, 'pnpm-lock.yaml')) return 'pnpm';
  if (await exists(root, 'yarn.lock')) return 'yarn';
  return 'npm';
}

/** Returns { build?: command, lint?: command, test?: command }. */
export async function detectChecks(root) {
  let detected = {};
  const pkg = await packageJson(root);
  if (pkg) {
    const manager = await packageManager(root);
    for (const name of CHECK_NAMES) {
      const script = pkg.scripts?.[name];
      if (script && !NPM_PLACEHOLDER.test(script)) detected[name] = `${manager} run ${name}`;
    }
  } else if (await exists(root, 'Cargo.toml')) {
    detected = { build: 'cargo build', lint: 'cargo clippy -- -D warnings', test: 'cargo test' };
  } else if (await exists(root, 'go.mod')) {
    detected = { build: 'go build ./...', lint: 'go vet ./...', test: 'go test ./...' };
  }
  for (const name of CHECK_NAMES) {
    if (config.checkCommands[name]) detected[name] = config.checkCommands[name];
  }
  return detected;
}

function checkEnv() {
  const env = { ...process.env, CI: 'true', FORCE_COLOR: '0' };
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  delete env.MCP_HTTP_SECRET;
  delete env.PANEL_KEY;
  // Set by `node --test`; if inherited, the project's own test run is silently skipped.
  delete env.NODE_TEST_CONTEXT;
  return env;
}

export async function runCommand(root, name, command) {
  const started = Date.now();
  const result = await run(command, [], { cwd: root, env: checkEnv(), shell: true, timeoutMs: config.checkTimeoutMs });
  return {
    name,
    command,
    passed: result.code === 0,
    exitCode: result.code,
    timedOut: result.timedOut,
    durationMs: Date.now() - started,
    output: redact(result.output).slice(-OUTPUT_TAIL),
  };
}

/** Install dependencies for Node projects that declare any. */
export async function installDependencies(root, { force = false } = {}) {
  const pkg = await packageJson(root);
  if (!pkg) return null;
  const declares = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
  if (!declares || (!force && (await exists(root, 'node_modules')))) return null;
  const manager = await packageManager(root);
  let command = `${manager} install --frozen-lockfile`;
  if (manager === 'npm') {
    command = (await exists(root, 'package-lock.json')) ? 'npm ci' : 'npm install --no-package-lock';
  }
  let result = await runCommand(root, 'install', command);
  // A lockfile can legitimately be out of date after the Implementer adds a dependency.
  if (!result.passed) result = await runCommand(root, 'install', `${manager} install`);
  return result;
}
