/**
 * Git operations.
 *
 * The token is handed to git through environment variables (never written to
 * .git/config or passed on the command line), and only for network commands.
 * Those commands run with hooks disabled so repository code never sees it.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config, redact, cloneUrl } from './config.js';
import { run } from './exec.js';

function baseEnv(extra = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...extra };
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  delete env.MCP_HTTP_SECRET;
  delete env.PANEL_KEY;
  return env;
}

function authEnv() {
  if (!config.token || !/^https?:/i.test(config.serverUrl)) return {};
  const basic = Buffer.from(`x-access-token:${config.token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${config.serverUrl}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

export async function git(cwd, args, { network = false, env = {}, allowFail = false } = {}) {
  const prefix = ['-c', 'core.quotePath=false'];
  if (network) prefix.push('-c', 'core.hooksPath=/dev/null');
  const result = await run('git', [...prefix, ...args], {
    cwd,
    env: baseEnv({ ...(network ? authEnv() : {}), ...env }),
    timeoutMs: network ? 300_000 : 120_000,
  });
  if (result.code !== 0 && !allowFail) {
    throw new Error(redact(`git ${args[0]} failed (exit ${result.code}): ${result.output.trim().slice(-2000)}`));
  }
  return result;
}

const out = async (cwd, args, options) => (await git(cwd, args, options)).stdout.trim();

export const clone = (repo, directory) =>
  git(path.dirname(directory), ['clone', '--', cloneUrl(repo), directory], { network: true });

export const fetch = (cwd) => git(cwd, ['fetch', '--prune', 'origin'], { network: true });

export async function originUrl(cwd) {
  const result = await git(cwd, ['remote', 'get-url', 'origin'], { allowFail: true });
  return result.code === 0 ? redact(result.stdout.trim()) : '';
}

/** True when an existing clone's origin points at the requested repository. */
export function originMatches(url, repo) {
  const normalize = (value) => value.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
  const actual = normalize(url);
  const expected = normalize(`${config.serverUrl}/${repo.fullName}`);
  if (actual === expected) return true;
  if (!/^https?:/i.test(config.serverUrl)) return false;
  const host = new URL(config.serverUrl).host.toLowerCase();
  const name = repo.fullName.toLowerCase();
  return actual === `git@${host}:${name}` || actual === `ssh://git@${host}/${name}`;
}

export async function defaultBranch(cwd) {
  const head = await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { allowFail: true });
  if (head.code === 0) return head.stdout.trim().replace(/^origin\//, '');
  const remote = await git(cwd, ['ls-remote', '--symref', 'origin', 'HEAD'], { network: true });
  const match = remote.stdout.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m);
  if (!match) throw new Error('Could not determine the default branch. Does the repository have any commits?');
  return match[1];
}

export async function currentBranch(cwd) {
  return out(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
}

export const revParse = (cwd, ref) => out(cwd, ['rev-parse', '--verify', ref]);

export async function refExists(cwd, ref) {
  return (await git(cwd, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true })).code === 0;
}

export const status = (cwd) => out(cwd, ['status', '--porcelain=v1', '--untracked-files=all']);

/** Keep the workflow folder out of commits without touching the project's .gitignore. */
export async function excludeWorkflowDir(cwd) {
  const gitPath = await out(cwd, ['rev-parse', '--git-path', 'info/exclude']);
  const file = path.resolve(cwd, gitPath);
  const current = await fs.readFile(file, 'utf8').catch(() => '');
  if (current.split(/\r?\n/).includes('.workflow/')) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${current && !current.endsWith('\n') ? '\n' : ''}.workflow/\n`);
}

/**
 * Tree hash of the working directory (tracked and untracked, ignoring ignored
 * files), computed through a temporary index so the real index is untouched.
 * It equals the tree of the commit that `git add -A` would produce.
 */
export async function workingTree(cwd) {
  const index = path.join(os.tmpdir(), `agents-factory-index-${randomUUID()}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(cwd, ['read-tree', 'HEAD'], { env });
    await git(cwd, ['add', '-A'], { env });
    return await out(cwd, ['write-tree'], { env });
  } finally {
    await fs.rm(index, { force: true });
  }
}

export async function changedFiles(cwd, base, tree, { includeDeleted = true } = {}) {
  const args = ['diff', '--name-only', '--no-renames', '-z'];
  if (!includeDeleted) args.push('--diff-filter=d');
  const result = await git(cwd, [...args, base, tree]);
  return result.stdout.split('\0').filter(Boolean);
}

export async function diffText(cwd, base, tree, { exclude = [], only = '' } = {}) {
  const pathspec = [only ? `:(literal)${only}` : '.', ...exclude.map((file) => `:(exclude,literal)${file}`)];
  const common = ['diff', '--no-color', '--no-ext-diff', '--no-textconv'];
  const stat = await git(cwd, [...common, '--stat', base, tree, '--', ...pathspec]);
  const patch = await git(cwd, [...common, base, tree, '--', ...pathspec]);
  return { stat: stat.stdout, patch: patch.stdout };
}

/** Fallback identity, only for settings the user has not configured. */
async function identity(cwd) {
  const args = [];
  if (!(await git(cwd, ['config', 'user.name'], { allowFail: true })).stdout.trim()) {
    args.push('-c', 'user.name=Agents Factory MCP');
  }
  if (!(await git(cwd, ['config', 'user.email'], { allowFail: true })).stdout.trim()) {
    args.push('-c', 'user.email=agents-factory-mcp@users.noreply.github.com');
  }
  return args;
}

export async function stash(cwd, message) {
  await git(cwd, [...(await identity(cwd)), 'stash', 'push', '--include-untracked', '-m', message]);
}

export async function commitAll(cwd, message) {
  await git(cwd, ['add', '-A']);
  if ((await git(cwd, ['diff', '--cached', '--quiet'], { allowFail: true })).code === 0) return false;
  await git(cwd, [...(await identity(cwd)), 'commit', '-m', message]);
  return true;
}

export const push = (cwd, branch) =>
  git(cwd, ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { network: true });
