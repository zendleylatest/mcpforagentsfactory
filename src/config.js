/**
 * Environment handling, repository parsing and secret redaction.
 */
import path from 'node:path';

/** Claude Desktop can pass an unfilled option through literally as "${user_config.x}". */
function clean(value) {
  const text = (value ?? '').trim();
  return /^\$\{.*\}$/.test(text) ? '' : text;
}

export function loadConfig(env = process.env) {
  const workspaceDir = clean(env.WORKSPACE_DIR);
  const timeout = Number(clean(env.CHECK_TIMEOUT_MS));
  return {
    token: clean(env.GITHUB_TOKEN),
    repo: clean(env.GITHUB_REPO),
    workspaceDir: workspaceDir ? path.resolve(workspaceDir) : '',
    serverUrl: (clean(env.GITHUB_SERVER_URL) || 'https://github.com').replace(/\/+$/, ''),
    apiUrl: (clean(env.GITHUB_API_URL) || 'https://api.github.com').replace(/\/+$/, ''),
    checkCommands: {
      build: clean(env.BUILD_CMD),
      lint: clean(env.LINT_CMD),
      test: clean(env.TEST_CMD),
    },
    checkTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 180_000,
    panelUrl: clean(env.PANEL_URL).replace(/\/+$/, ''),
    panelKey: clean(env.PANEL_KEY),
    readyLabel: clean(env.AGENT_READY_LABEL) || 'agent-ready',
    allowExternalIssues: clean(env.ALLOW_EXTERNAL_ISSUES).toLowerCase() === 'true',
    httpSecret: clean(env.MCP_HTTP_SECRET),
    httpPort: clean(env.MCP_HTTP_PORT) === '' ? 3333 : Number(clean(env.MCP_HTTP_PORT)),
    allowMissingChecks: clean(env.ALLOW_MISSING_CHECKS).toLowerCase() === 'true',
  };
}

export const config = loadConfig();

/** Remove the GitHub token (raw and base64 forms) and URL credentials from any text. */
export function redact(text) {
  let out = String(text ?? '');
  if (config.token) {
    const basic = Buffer.from(`x-access-token:${config.token}`).toString('base64');
    out = out.split(config.token).join('***').split(basic).join('***');
  }
  if (config.panelKey) out = out.split(config.panelKey).join('***');
  if (config.httpSecret) out = out.split(config.httpSecret).join('***');
  return out.replace(/(https?:\/\/)[^/\s:@]+(:[^/\s@]*)?@/g, '$1');
}

const NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;

function host(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Accepts "owner/repo", "https://<server>/owner/repo(.git)" or "git@<server>:owner/repo(.git)".
 * Only the configured GitHub server is allowed, so the token is never sent elsewhere.
 */
export function parseRepo(input) {
  let text = String(input ?? '').trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const serverHost = host(config.serverUrl);

  const ssh = text.match(/^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/i);
  if (ssh) {
    if (ssh[1].toLowerCase() !== serverHost) throw new Error(`Only repositories on ${serverHost} are supported.`);
    text = ssh[2];
  } else if (text.includes('://')) {
    if (text.toLowerCase().startsWith(`${config.serverUrl.toLowerCase()}/`)) {
      text = text.slice(config.serverUrl.length + 1);
    } else {
      throw new Error(`Only repositories on ${config.serverUrl} are supported.`);
    }
  }

  const parts = text.split('/');
  if (parts.length !== 2 || !parts.every((part) => NAME.test(part) && part !== '.' && part !== '..')) {
    throw new Error(`Invalid repository "${input}". Use "owner/repo" or a repository URL.`);
  }
  return { owner: parts[0], repo: parts[1], fullName: `${parts[0]}/${parts[1]}` };
}

export function cloneUrl({ owner, repo }) {
  return `${config.serverUrl}/${owner}/${repo}.git`;
}
