/**
 * End to end: the real panel Worker (wrangler dev, local D1) and the real MCP
 * server, with a local git remote and a fake GitHub API.
 *   npm run test:panel     (needs "npm ci" in the root and in panel/)
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const panelDir = fileURLToPath(new URL('..', import.meta.url));
const serverEntry = fileURLToPath(new URL('../../src/server.js', import.meta.url));
const wrangler = path.join(panelDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-panel-'));
const persist = process.env.PERSIST || path.join(temp, 'd1');
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRETS = { ADMIN_PASSWORD: 'correct horse battery', SESSION_SECRET: 's'.repeat(40), AGENT_KEY: 'k'.repeat(40) };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const put = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

const seed = path.join(temp, 'seed');
put(path.join(seed, 'package.json'), JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node check.js' } }));
put(path.join(seed, 'check.js'), 'process.exit(0);\n');
git(seed, 'init', '-b', 'main');
git(seed, 'add', '-A');
git(seed, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-m', 'seed');
fs.mkdirSync(path.join(temp, 'remotes', 'acme'), { recursive: true });
git(temp, 'clone', '--bare', seed, path.join(temp, 'remotes', 'acme', 'demo.git'));

const api = http.createServer((request, response) => {
  request.resume();
  request.on('end', () => {
    response.setHeader('Content-Type', 'application/json');
    response.writeHead(201).end(JSON.stringify({ number: 1, html_url: 'https://example.test/pr/1' }));
  });
});
await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));

const local = ['--local', '--persist-to', persist];
const schema = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'agents-factory', ...local, '--file=schema.sql'], {
  cwd: panelDir,
  encoding: 'utf8',
});
assert.equal(schema.status, 0, schema.stderr);

const vars = Object.entries(SECRETS).flatMap(([name, value]) => ['--var', `${name}:${value}`]);
const panel = spawn(process.execPath, [wrangler, 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', persist, ...vars], {
  cwd: panelDir,
  stdio: 'ignore',
});
let client;

const owner = async (route, { method = 'GET', body, cookie } = {}) => {
  const response = await fetch(`${BASE}/api/${route}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie') };
};

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  assert.ok(!text.includes(SECRETS.AGENT_KEY), 'agent key leaked');
  return result.isError ? { error: text } : JSON.parse(text);
}
const ok = async (name, args) => {
  const result = await call(name, args);
  assert.equal(result.error, undefined, `${name}: ${result.error}`);
  return result;
};

try {
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${BASE}/api/apps`).then(() => true, () => false)) break;
    assert.ok(attempt < 120, 'panel did not start');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const page = await fetch(`${BASE}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal((await owner('apps')).status, 401);
  assert.equal((await fetch(`${BASE}/api/agent/claim`, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).status, 401);
  const login = await owner('login', { method: 'POST', body: { password: SECRETS.ADMIN_PASSWORD } });
  assert.equal(login.status, 200);
  assert.match(login.cookie, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = login.cookie.split(';')[0];
  assert.equal((await owner('apps', { cookie: `${cookie.slice(0, -1)}0x` })).status, 401);

  const checklists = { plan: ['Covers an empty name'], test: ['Default greeting is tested'] };
  const app = await owner('apps', { method: 'POST', cookie, body: { name: 'Demo', repo: 'acme/demo', description: 'Greeting app', checklists } });
  assert.equal(app.status, 201);
  const job = await owner('jobs', { method: 'POST', cookie, body: { appId: app.data.id, command: 'Add a greet function' } });
  assert.equal(job.status, 201);

  client = new Client({ name: 'panel-e2e', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env: {
        ...process.env,
        GITHUB_TOKEN: 'test-token',
        GITHUB_REPO: '',
        WORKSPACE_DIR: path.join(temp, 'apps'),
        GITHUB_SERVER_URL: pathToFileURL(path.join(temp, 'remotes')).href,
        GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
        PANEL_URL: BASE,
        PANEL_KEY: SECRETS.AGENT_KEY,
      },
      stderr: 'ignore',
    }),
  );

  const claimed = await ok('next_job');
  assert.equal(claimed.job.id, job.data.id);
  assert.equal(claimed.resume, false);
  await ok('init_task', { title: 'Add greet', description: 'Greeting app. Add a greet function' });

  const plan = '## Steps\n1. Add greet and cover the empty name case.\n\n## Affected files\n- src/greet.js\n\n## Edge cases\n- Empty name.';
  const submitted = await ok('submit_artifact', { stage: 'PLAN', content: plan });
  assert.deepEqual(submitted.nextAction.checklist, checklists.plan);
  const refused = await call('gatekeeper_verdict', { stage: 'PLAN', passed: true, feedback: 'Looks complete to me.' });
  assert.match(refused.error, /checklist items not passed/);
  const answer = (item) => [{ item, passed: true, evidence: 'Listed under Edge cases.' }];
  await ok('gatekeeper_verdict', { stage: 'PLAN', passed: true, feedback: 'Plan covers it.', checklist: answer(checklists.plan[0]) });

  await ok('submit_artifact', { stage: 'DESIGN', content: '## Architecture\nOne module.\n\n## Data flow\nName in, text out.\n\n## Interface design\ngreet(name)' });
  await ok('gatekeeper_verdict', { stage: 'DESIGN', passed: false, feedback: 'Say what happens for an empty name.', routeBackTo: 'DESIGNER' });
  await ok('submit_artifact', { stage: 'DESIGN', content: '## Architecture\nOne module.\n\n## Data flow\nName in, text out; empty gives world.\n\n## Interface design\ngreet(name)' });
  await ok('gatekeeper_verdict', { stage: 'DESIGN', passed: true, feedback: 'Empty name is specified.' });

  await ok('write_file', { path: 'src/greet.js', content: "export const greet = (name) => `Hello, ${name || 'world'}`;\n" });
  await ok('submit_artifact', { stage: 'IMPLEMENT', content: '## Changes\nAdded src/greet.js with greet.\n\n## Testing\ncheck.js runs; default greeting reviewed.' });
  await ok('run_project_checks');
  await ok('git_diff');
  await ok('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: true, feedback: 'Checks pass, diff read.', checklist: answer(checklists.test[0]) });
  await ok('create_github_pr');

  const done = (await owner('jobs', { cookie })).data.find((item) => item.id === job.data.id);
  assert.equal(done.status, 'done');
  assert.equal(done.pr_url, 'https://example.test/pr/1');
  const events = (await owner(`events?job=${job.data.id}`, { cookie })).data;
  for (const type of ['claimed', 'started', 'handoff', 'approved', 'rejected', 'edit', 'checks', 'pr', 'done']) {
    assert.ok(events.some((event) => event.type === type), `missing event ${type}`);
  }

  // The fields the animation reads.
  const rejected = events.find((event) => event.type === 'rejected');
  assert.deepEqual([rejected.from, rejected.to, rejected.stage], ['GATEKEEPER', 'DESIGNER', 'DESIGN']);

  // A cancelled command stops the agents; nothing is left in the queue.
  const second = await owner('jobs', { method: 'POST', cookie, body: { appId: app.data.id, command: 'Add a farewell function' } });
  await ok('next_job');
  await ok('init_task', { title: 'Add farewell' });
  await owner(`jobs/${second.data.id}/cancel`, { method: 'POST', cookie, body: {} });
  await ok('submit_artifact', { stage: 'PLAN', content: plan });
  const stopped = await call('gatekeeper_verdict', { stage: 'PLAN', passed: true, feedback: 'Plan covers it.', checklist: answer(checklists.plan[0]) });
  assert.match(stopped.error, /cancelled/);
  assert.equal((await ok('next_job')).job, null);

  // A blocked command reports its question, and "Run again" starts it afresh.
  const third = await owner('jobs', { method: 'POST', cookie, body: { appId: app.data.id, command: 'Add prices' } });
  await ok('next_job');
  await ok('init_task', { title: 'Add prices' });
  await ok('finish_job', { status: 'blocked', result: 'Which currency should prices use?' });
  const blocked = (await owner('jobs', { cookie })).data.find((item) => item.id === third.data.id);
  assert.equal(blocked.status, 'blocked');
  await owner(`jobs/${third.data.id}/requeue`, { method: 'POST', cookie, body: { note: 'Use PKR.' } });
  const again = await ok('next_job');
  assert.match(again.job.command, /Use PKR/);
  await ok('init_task', { title: 'Add prices in PKR' });

  // Password guessing is throttled.
  let last;
  for (let n = 0; n < 7; n += 1) last = await owner('login', { method: 'POST', body: { password: 'wrong' } });
  assert.equal(last.status, 429);

  console.log('PANEL E2E PASSED');
} finally {
  await client?.close();
  api.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(panel.pid), '/T', '/F'], { stdio: 'ignore' });
  else panel.kill();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
