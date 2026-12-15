/**
 * Minimal GitHub REST client (Node's built-in fetch).
 */
import { config, redact } from './config.js';

async function request(method, route, body) {
  if (!config.token) throw new Error('GITHUB_TOKEN is not set. It is required for GitHub API calls.');
  const response = await fetch(`${config.apiUrl}${route}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'User-Agent': 'agents-factory-mcp',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = (data.errors ?? []).map((error) => error.message).filter(Boolean).join('; ');
    const error = new Error(redact(`GitHub API ${response.status}: ${data.message ?? response.statusText} ${details}`.trim()));
    error.status = response.status;
    throw error;
  }
  return data;
}

const base = ({ owner, repo }) => `/repos/${owner}/${repo}`;

export async function getIssue(repo, number) {
  const issue = await request('GET', `${base(repo)}/issues/${number}`);
  return { number: issue.number, title: issue.title, body: issue.body ?? '', url: issue.html_url };
}

/** Create a pull request, or return the already-open one for this branch. */
export async function openPullRequest(repo, { title, body, head, baseBranch, draft }) {
  try {
    const pr = await request('POST', `${base(repo)}/pulls`, { title, body, head, base: baseBranch, draft });
    return { number: pr.number, url: pr.html_url, existing: false };
  } catch (error) {
    if (error.status !== 422) throw error;
    const query = `head=${encodeURIComponent(`${repo.owner}:${head}`)}&state=open`;
    const [pr] = await request('GET', `${base(repo)}/pulls?${query}`);
    if (!pr) throw error;
    return { number: pr.number, url: pr.html_url, existing: true };
  }
}
