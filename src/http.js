/**
 * Optional Streamable HTTP transport, for clients that cannot start a local
 * process (Claude on the web, through an HTTPS tunnel).
 *
 * Anyone holding the URL can drive the server, so it listens on 127.0.0.1 only
 * and every request must carry a long secret in its path.
 */
import http from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from './config.js';

const MAX_BODY = 4 * 1024 * 1024;

const digest = (text) => createHash('sha256').update(text).digest();

function reply(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function startHttp(createServer) {
  if (!config.workspaceDir) {
    throw new Error('HTTP mode requires WORKSPACE_DIR, so remote callers cannot choose arbitrary folders.');
  }
  const secret = config.httpSecret || randomBytes(32).toString('hex');
  if (!/^[A-Za-z0-9_-]{32,}$/.test(secret)) {
    throw new Error('MCP_HTTP_SECRET must be at least 32 characters: letters, digits, "-" or "_".');
  }
  const expected = digest(`/mcp/${secret}`);

  const listener = http.createServer(async (request, response) => {
    const route = (request.url ?? '').split('?')[0];
    if (!timingSafeEqual(digest(route), expected)) return reply(response, 404, 'Not found');
    // Stateless: there is no server-initiated stream or session to delete.
    if (request.method !== 'POST') return reply(response, 405, 'Method not allowed');

    let body;
    try {
      body = await readJson(request);
    } catch {
      return reply(response, 400, 'Invalid request body');
    }
    try {
      // Plain JSON responses: Cloudflare quick tunnels do not support SSE.
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const server = createServer();
      response.on('close', () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      console.error(`HTTP request failed: ${error.message}`);
      if (!response.headersSent) reply(response, 500, 'Internal error');
    }
  });

  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(config.httpPort, '127.0.0.1', resolve);
  });
  console.error(`Listening on http://127.0.0.1:${listener.address().port}/mcp/${secret}`);
  console.error('Keep this URL private: it gives control of the workspace and repository.');
  return listener;
}
