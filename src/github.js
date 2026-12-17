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

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Open issues carrying the ready label, oldest first. Pull requests, issues that
 * already have an agent branch open, and (by default) issues written by people
 * without write access are left out.
 */
export async function listReadyIssues(repo, { label, limit = 10, allowExternal = false }) {
  const query = new URLSearchParams({ labels: label, state: 'open', sort: 'created', direction: 'asc', per_page: '50' });
  const items = await request('GET', `${base(repo)}/issues?${query}`);
  const pulls = await request('GET', `${base(repo)}/pulls?state=open&per_page=100`);
  const heads = pulls.map((pull) => pull.head?.ref ?? '');
  return items
    .filter((issue) => !issue.pull_request)
    .filter((issue) => allowExternal || TRUSTED.has(issue.author_association))
    .filter((issue) => !heads.some((head) => head.startsWith(`agent/${issue.number}-`)))
    .slice(0, limit)
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      url: issue.html_url,
      author: issue.user?.login,
      authorAssociation: issue.author_association,
      labels: (issue.labels ?? []).map((item) => (typeof item === 'string' ? item : item.name)),
      updatedAt: issue.updated_at,
      excerpt: (issue.body ?? '').slice(0, 400),
    }));
}

export const commentOnIssue = (repo, number, body) =>
  request('POST', `${base(repo)}/issues/${number}/comments`, { body });

/** Add one label and remove another (a missing label to remove is fine). */
export async function swapLabels(repo, number, { remove, add }) {
  await request('POST', `${base(repo)}/issues/${number}/labels`, { labels: [add] });
  try {
    await request('DELETE', `${base(repo)}/issues/${number}/labels/${encodeURIComponent(remove)}`);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
}
