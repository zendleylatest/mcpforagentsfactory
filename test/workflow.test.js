/**
 * End-to-end test: drives the real server over stdio against a local bare git
 * repository and a fake GitHub API.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const TOKEN = 'test-token-value';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-factory-test-'));
const workspace = path.join(temp, 'workspace');
const remote = path.join(temp, 'remotes', 'acme', 'demo.git');
const pullRequests = [];
let client;
let api;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const put = (root, file, content) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  assert.ok(!text.includes(TOKEN), 'token leaked into a tool result');
  return result.isError ? { error: text } : JSON.parse(text);
}

async function ok(name, args) {
  const result = await call(name, args);
  assert.equal(result.error, undefined, `${name}: ${result.error}`);
  return result;
}

async function fails(name, args, pattern) {
  const result = await call(name, args);
  assert.match(result.error ?? '(succeeded)', pattern, name);
}

const PLAN = '## Steps\n1. Add a greet function and its test.\n\n## Affected files\n- src/greet.js\n\n## Edge cases\n- Empty name falls back to "world".';
const DESIGN = '## Architecture\nOne pure module exporting greet().\n\n## Data flow\nname string in, greeting string out.\n\n## Interface design\ngreet(name?: string): string';
const IMPLEMENT = '## Changes\nAdded src/greet.js with the greet function.\n\n## Testing\ncheck.js asserts both the default and a named greeting.';

before(async () => {
  const seed = path.join(temp, 'seed');
  fs.mkdirSync(seed, { recursive: true });
  put(seed, 'package.json', JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node check.js' } }));
  put(seed, 'check.js', "import fs from 'node:fs';\nif (fs.existsSync('src/greet.js')) {\n  const { greet } = await import('./src/greet.js');\n  if (greet() !== 'Hello, world') throw new Error('bad default');\n}\n");
  git(seed, 'init', '-b', 'main');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-m', 'seed');
  fs.mkdirSync(path.dirname(remote), { recursive: true });
  git(temp, 'clone', '--bare', seed, remote);

  api = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);
      response.setHeader('Content-Type', 'application/json');
      if (request.method === 'POST' && request.url === '/repos/acme/demo/pulls') {
        pullRequests.push(JSON.parse(body));
        response.writeHead(201).end(JSON.stringify({ number: 1, html_url: 'https://example.test/pr/1' }));
      } else {
        response.writeHead(404).end('{"message":"Not Found"}');
      }
    });
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));

  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [process.env.SERVER_ENTRY || fileURLToPath(new URL('../src/server.js', import.meta.url))],
      env: {
        ...process.env,
        GITHUB_TOKEN: TOKEN,
        GITHUB_REPO: 'acme/demo',
        WORKSPACE_DIR: workspace,
        GITHUB_SERVER_URL: pathToFileURL(path.join(temp, 'remotes')).href,
        GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
      },
      stderr: 'ignore',
    }),
  );
});

after(async () => {
  await client?.close();
  api?.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
});

test('full workflow with stage locks and root-cause routing', async () => {
  const { tools } = await client.listTools();
  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(tools.map((t) => t.name).sort(), manifest.tools.map((t) => t.name).sort());
  const prompt = await client.getPrompt({ name: 'agent_workflow' });
  assert.match(prompt.messages[0].content.text, /GATEKEEPER/);

  assert.equal((await ok('connect_github_repo')).action, 'cloned');
  const task = await ok('init_task', { title: 'Add greeting' });
  assert.equal(task.branch, 'agent/add-greeting');
  assert.deepEqual(task.detectedChecks, ['test']);

  // Stages cannot be skipped.
  await fails('submit_artifact', { stage: 'DESIGN', content: DESIGN }, /Stage lock/);
  await fails('write_file', { path: 'src/greet.js', content: 'x' }, /Stage lock/);
  await fails('create_github_pr', {}, /Stage lock/);
  await fails('gatekeeper_verdict', { stage: 'PLAN', passed: true, feedback: 'nothing to see yet' }, /not been submitted/);
  await fails('submit_artifact', { stage: 'PLAN', content: 'x'.repeat(100) }, /Missing markdown headings/);

  await ok('submit_artifact', { stage: 'PLAN', content: PLAN });
  await fails('gatekeeper_verdict', { stage: 'PLAN', passed: false, feedback: 'needs more detail' }, /routeBackTo is required/);
  await fails('gatekeeper_verdict', { stage: 'PLAN', passed: false, feedback: 'needs more detail', routeBackTo: 'DESIGNER' }, /forward/);
  await ok('gatekeeper_verdict', { stage: 'PLAN', passed: true, feedback: 'Plan covers the requirement.' });
  await ok('submit_artifact', { stage: 'DESIGN', content: DESIGN });
  await ok('gatekeeper_verdict', { stage: 'DESIGN', passed: true, feedback: 'Design matches the plan.' });

  // Sandbox.
  for (const bad of ['../escape.txt', '.git/config', '.workflow/state.json', '.GIT./config', '.env']) {
    await fails('write_file', { path: bad, content: 'x' }, /not allowed|outside|secrets/);
  }
  await fails('submit_artifact', { stage: 'IMPLEMENT', content: IMPLEMENT }, /No code changes/);

  // A buggy implementation cannot be approved.
  await ok('write_file', { path: 'src/greet.js', content: "export const greet = (name) => `Hi, ${name || 'world'}`;\n" });
  await ok('submit_artifact', { stage: 'IMPLEMENT', content: IMPLEMENT });
  await fails('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: true, feedback: 'looks good to me' }, /has not run/);
  assert.equal((await ok('run_project_checks')).passed, false);
  await fails('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: true, feedback: 'looks good to me' }, /checks failed/);

  // A design-level failure re-locks IMPLEMENT.
  const routed = await ok('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: false, feedback: 'Greeting format was unspecified.', routeBackTo: 'DESIGNER' });
  assert.equal(routed.phase, 'DESIGN');
  await fails('edit_file', { path: 'src/greet.js', oldText: 'Hi', newText: 'Hello' }, /Stage lock/);
  await ok('submit_artifact', { stage: 'DESIGN', content: `${DESIGN}\nThe greeting starts with "Hello".` });
  await ok('gatekeeper_verdict', { stage: 'DESIGN', passed: true, feedback: 'Format is now specified.' });

  await ok('edit_file', { path: 'src/greet.js', oldText: 'Hi,', newText: 'Hello,' });
  await ok('submit_artifact', { stage: 'IMPLEMENT', content: IMPLEMENT });
  assert.equal((await ok('run_project_checks')).passed, true);
  await fails('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: true, feedback: 'checks pass' }, /git_diff/);
  const diff = await ok('git_diff');
  assert.match(diff.diff, /Hello,/);
  assert.equal(diff.nextOffset, null);
  const approved = await ok('gatekeeper_verdict', { stage: 'IMPLEMENT', passed: true, feedback: 'Tests pass and diff reviewed.' });
  assert.equal(approved.phase, 'READY_FOR_PR');

  // Code changed after approval is never pushed.
  put(workspace, 'sneaky.txt', 'unreviewed');
  await fails('create_github_pr', {}, /changed after approval/);
  fs.rmSync(path.join(workspace, 'sneaky.txt'));

  const result = await ok('create_github_pr', { title: 'Add greeting' });
  assert.equal(result.pullRequest.url, 'https://example.test/pr/1');
  assert.equal(pullRequests[0].head, 'agent/add-greeting');
  assert.equal(pullRequests[0].base, 'main');
  assert.equal(git(remote, 'show', 'agent/add-greeting:src/greet.js').includes('Hello,'), true);
  assert.equal(git(remote, 'ls-tree', '-r', '--name-only', 'agent/add-greeting').includes('.workflow'), false);
  assert.equal((await ok('get_workflow_status')).phase, 'COMPLETED');

  // The next task branches from the default branch, not the previous task.
  const second = await ok('init_task', { title: 'Add greeting' });
  assert.equal(second.branch, 'agent/add-greeting-2');
  assert.equal(fs.existsSync(path.join(workspace, 'src', 'greet.js')), false);
});
