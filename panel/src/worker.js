/**
 * Private admin panel API. Two kinds of caller:
 *   - the owner, signed in with ADMIN_PASSWORD (HttpOnly session cookie);
 *   - the laptop's MCP server, with AGENT_KEY (only /api/agent/*).
 * The panel only stores a queue. The laptop polls it, so nothing connects inwards.
 */
const SESSION_SECONDS = 12 * 60 * 60;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LISTS = ['plan', 'design', 'develop', 'test'];
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });

const encoder = new TextEncoder();
const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
}

/** Compare through a keyed hash, so timing says nothing about the secret. */
async function same(secret, a, b) {
  return (await sign(secret, `cmp:${a}`)) === (await sign(secret, `cmp:${b}`));
}

async function signedIn(request, env) {
  const token = (request.headers.get('Cookie') ?? '').match(/(?:^|;\s*)session=(\d+)\.([0-9a-f]{64})/);
  if (!token || Number(token[1]) < Date.now()) return false;
  return same(env.SESSION_SECRET, token[2], await sign(env.SESSION_SECRET, `session:${token[1]}`));
}

const cookie = (value, maxAge) => `session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;

async function login(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const since = Date.now() - FAILURE_WINDOW_MS;
  await env.DB.prepare('DELETE FROM login_failures WHERE at < ?').bind(since).run();
  const { count } = await env.DB.prepare('SELECT COUNT(*) AS count FROM login_failures WHERE ip = ?').bind(ip).first();
  if (count >= MAX_FAILURES) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');

  const { password } = await body(request);
  if (!(await same(env.SESSION_SECRET, String(password ?? ''), env.ADMIN_PASSWORD))) {
    await env.DB.prepare('INSERT INTO login_failures (ip, at) VALUES (?, ?)').bind(ip, Date.now()).run();
    throw new HttpError(401, 'Wrong password.');
  }
  const expires = Date.now() + SESSION_SECONDS * 1000;
  const token = `${expires}.${await sign(env.SESSION_SECRET, `session:${expires}`)}`;
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(token, SESSION_SECONDS) });
}

async function body(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new HttpError(415, 'Send JSON.');
  }
  const text = await request.text();
  if (text.length > 100_000) throw new HttpError(413, 'Too large.');
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new HttpError(400, 'Invalid JSON.');
  }
}

function text(value, name, max, { min = 0 } = {}) {
  const result = String(value ?? '').trim();
  if (result.length < min) throw new HttpError(400, `${name} is required.`);
  if (result.length > max) throw new HttpError(400, `${name} is too long.`);
  return result;
}

function appFields(input) {
  const repo = text(input.repo, 'Repository', 200, { min: 3 });
  if (!REPO.test(repo) || repo.split('/').some((part) => part === '.' || part === '..')) {
    throw new HttpError(400, 'Repository must look like owner/name.');
  }
  const checklists = {};
  for (const list of LISTS) {
    const items = input.checklists?.[list] ?? [];
    if (!Array.isArray(items) || items.length > 30) throw new HttpError(400, `Checklist "${list}" allows 30 items.`);
    checklists[list] = [...new Set(items.map((item) => text(item, 'Checklist item', 300)).filter(Boolean))];
  }
  return {
    name: text(input.name, 'Name', 100, { min: 1 }),
    repo,
    description: text(input.description, 'Description', 10_000),
    checklists: JSON.stringify(checklists),
  };
}

const now = () => new Date().toISOString();
const parseApp = (row) => ({ ...row, checklists: JSON.parse(row.checklists), paused: Boolean(row.paused) });

async function addEvent(env, jobId, event) {
  await env.DB.prepare(
    'INSERT INTO events (job_id, type, from_role, to_role, stage, message, data, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      jobId,
      String(event.type ?? 'info').slice(0, 30),
      event.from ? String(event.from).slice(0, 20) : null,
      event.to ? String(event.to).slice(0, 20) : null,
      event.stage ? String(event.stage).slice(0, 20) : null,
      String(event.message ?? '').slice(0, 2000),
      event.data ? JSON.stringify(event.data).slice(0, 20_000) : null,
      now(),
    )
    .run();
}

/** The job being worked on, or else the oldest queued job of an app that is not paused. */
async function claim(env) {
  const select = (status) =>
    env.DB.prepare(
      'SELECT jobs.* FROM jobs JOIN apps ON apps.id = jobs.app_id WHERE jobs.status = ? AND apps.paused = 0 ORDER BY jobs.id LIMIT 1',
    )
      .bind(status)
      .first();

  let job = await select('running');
  if (!job) {
    // One job at a time: a paused app's running job still blocks the queue.
    if (await env.DB.prepare("SELECT id FROM jobs WHERE status = 'running'").first()) return { job: null };
    job = await select('queued');
    if (!job) return { job: null };
    const update = await env.DB.prepare("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'")
      .bind(now(), job.id)
      .run();
    if (!update.meta.changes) return { job: null };
    await addEvent(env, job.id, { type: 'claimed', to: 'PLANNER', message: 'The laptop picked up the command.' });
  }
  const app = parseApp(await env.DB.prepare('SELECT * FROM apps WHERE id = ?').bind(job.app_id).first());
  return {
    job: { id: job.id, command: job.command },
    app: { id: app.id, name: app.name, repo: app.repo, description: app.description, checklists: app.checklists },
  };
}

async function agentRoute(request, env, path) {
  const key = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  if (!(await same(env.SESSION_SECRET, key, env.AGENT_KEY))) throw new HttpError(401, 'Bad agent key.');
  if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
  if (path === 'claim') return json(await claim(env));

  const match = path.match(/^jobs\/(\d+)\/(events|finish)$/);
  if (!match) throw new HttpError(404, 'Not found.');
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(Number(match[1])).first();
  if (!job) throw new HttpError(404, 'No such job.');
  const input = await body(request);

  if (match[2] === 'events') {
    await addEvent(env, job.id, input);
    return json({ status: job.status });
  }
  if (!['done', 'blocked', 'failed'].includes(input.status)) throw new HttpError(400, 'Bad status.');
  if (job.status !== 'running') return json({ status: job.status });
  const result = String(input.result ?? '').slice(0, 4000);
  const prUrl = /^https:\/\//.test(input.prUrl ?? '') ? String(input.prUrl).slice(0, 500) : null;
  await env.DB.prepare('UPDATE jobs SET status = ?, result = ?, pr_url = ?, updated_at = ? WHERE id = ?')
    .bind(input.status, result, prUrl, now(), job.id)
    .run();
  await addEvent(env, job.id, { type: input.status, message: result });
  return json({ status: input.status });
}

async function ownerRoute(request, env, path, url) {
  const { method } = request;
  if (path === 'apps' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM apps ORDER BY id DESC').all();
    return json(results.map(parseApp));
  }
  if (path === 'apps' && method === 'POST') {
    const app = appFields(await body(request));
    const run = await env.DB.prepare('INSERT INTO apps (name, repo, description, checklists, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(app.name, app.repo, app.description, app.checklists, now())
      .run();
    return json({ id: run.meta.last_row_id }, 201);
  }

  const appId = path.match(/^apps\/(\d+)$/);
  if (appId && method === 'PUT') {
    const input = await body(request);
    const id = Number(appId[1]);
    if (typeof input.paused === 'boolean') {
      await env.DB.prepare('UPDATE apps SET paused = ? WHERE id = ?').bind(input.paused ? 1 : 0, id).run();
    } else {
      const app = appFields(input);
      await env.DB.prepare('UPDATE apps SET name = ?, repo = ?, description = ?, checklists = ? WHERE id = ?')
        .bind(app.name, app.repo, app.description, app.checklists, id)
        .run();
    }
    return json({ ok: true });
  }

  if (path === 'jobs' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT jobs.*, apps.name AS app_name FROM jobs JOIN apps ON apps.id = jobs.app_id ORDER BY jobs.id DESC LIMIT 100',
    ).all();
    return json(results);
  }
  if (path === 'jobs' && method === 'POST') {
    const input = await body(request);
    const command = text(input.command, 'Command', 5000, { min: 5 });
    if (!(await env.DB.prepare('SELECT id FROM apps WHERE id = ?').bind(Number(input.appId)).first())) {
      throw new HttpError(400, 'Choose an app.');
    }
    const run = await env.DB.prepare('INSERT INTO jobs (app_id, command, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .bind(Number(input.appId), command, now(), now())
      .run();
    return json({ id: run.meta.last_row_id }, 201);
  }

  const action = path.match(/^jobs\/(\d+)\/(cancel|requeue)$/);
  if (action && method === 'POST') {
    const id = Number(action[1]);
    const input = await body(request);
    const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first();
    if (!job) throw new HttpError(404, 'No such job.');
    if (action[2] === 'cancel') {
      if (!['queued', 'running'].includes(job.status)) throw new HttpError(409, 'That job already ended.');
      await env.DB.prepare("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(now(), id).run();
      await addEvent(env, id, { type: 'cancelled', message: 'Cancelled by the owner.' });
    } else {
      if (['queued', 'running'].includes(job.status)) throw new HttpError(409, 'That job is still active.');
      const note = text(input.note, 'Note', 2000);
      const command = note ? `${job.command}\n\nOwner note: ${note}` : job.command;
      await env.DB.prepare("UPDATE jobs SET status = 'queued', command = ?, result = NULL, pr_url = NULL, updated_at = ? WHERE id = ?")
        .bind(command, now(), id)
        .run();
      await addEvent(env, id, { type: 'requeued', message: note || 'Queued again.' });
    }
    return json({ ok: true });
  }

  if (path === 'events' && method === 'GET') {
    const jobId = Number(url.searchParams.get('job'));
    const after = Number(url.searchParams.get('after') ?? 0);
    const { results } = await env.DB.prepare('SELECT * FROM events WHERE job_id = ? AND id > ? ORDER BY id LIMIT 500')
      .bind(jobId, after)
      .all();
    return json(
      results.map(({ from_role: from, to_role: to, data, ...row }) => ({ ...row, from, to, data: data ? JSON.parse(data) : null })),
    );
  }
  throw new HttpError(404, 'Not found.');
}

function configured(env) {
  return env.ADMIN_PASSWORD?.length >= 12 && env.SESSION_SECRET?.length >= 32 && env.AGENT_KEY?.length >= 32;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const path = url.pathname.slice('/api/'.length).replace(/\/+$/, '');
    try {
      // Fail closed: weak or missing secrets disable the whole API.
      if (!configured(env)) {
        throw new HttpError(503, 'Set ADMIN_PASSWORD (12+), SESSION_SECRET (32+) and AGENT_KEY (32+).');
      }
      if (path.startsWith('agent/')) return await agentRoute(request, env, path.slice('agent/'.length));
      if (path === 'login' && request.method === 'POST') return await login(request, env);
      if (!(await signedIn(request, env))) throw new HttpError(401, 'Sign in first.');
      if (path === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
      return await ownerRoute(request, env, path, url);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: 'Server error.' }, 500);
    }
  },
};
