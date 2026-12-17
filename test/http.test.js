/** HTTP mode: secret path, method limits and the required workspace. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
const SECRET = 'a'.repeat(40);
const env = (extra) => ({ ...process.env, MCP_HTTP_PORT: '0', MCP_HTTP_SECRET: SECRET, ...extra });

test('HTTP mode refuses to start without WORKSPACE_DIR or with a weak secret', () => {
  for (const [extra, pattern] of [
    [{ WORKSPACE_DIR: '' }, /WORKSPACE_DIR/],
    [{ WORKSPACE_DIR: os.tmpdir(), MCP_HTTP_SECRET: 'short' }, /at least 32/],
  ]) {
    const result = spawnSync(process.execPath, [server, '--http'], { env: env(extra), encoding: 'utf8', timeout: 30_000 });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, pattern);
  }
});

test('HTTP mode serves tools only on the secret path', async (t) => {
  const child = spawn(process.execPath, [server, '--http'], { env: env({ WORKSPACE_DIR: os.tmpdir() }) });
  t.after(() => child.kill());
  const url = await new Promise((resolve, reject) => {
    let log = '';
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const match = log.match(/Listening on (\S+)/);
      if (match) resolve(new URL(match[1]));
    });
    child.on('exit', () => reject(new Error(log)));
  });

  const wrong = await fetch(new URL('/mcp/wrong', url), { method: 'POST', body: '{}' });
  assert.equal(wrong.status, 404);
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(url, { method: 'POST', body: 'not json' })).status, 400);

  const client = new Client({ name: 'http-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url));
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 18);
  const result = await client.callTool({ name: 'git_status', arguments: {} });
  assert.match(result.content[0].text, /Not connected/);
});
