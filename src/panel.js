/**
 * Link to the owner's admin panel. The laptop only makes outbound requests:
 * it claims a job, reports progress and finishes it. Nothing connects inwards.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, redact } from './config.js';

export const enabled = () => Boolean(config.panelUrl && config.panelKey);

let cancelledJob = null;

function assertConfigured() {
  if (!enabled()) throw new Error('The admin panel is not configured. Set PANEL_URL and PANEL_KEY.');
  if (!config.workspaceDir) throw new Error('Set WORKSPACE_DIR to the folder that will hold one clone per app.');
  const url = new URL(config.panelUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('PANEL_URL must use https.');
}

async function request(route, body = {}, timeoutMs = 15_000) {
  assertConfigured();
  const response = await fetch(`${config.panelUrl}/api/agent/${route}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.panelKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Panel ${response.status}: ${data.error ?? response.statusText}`);
  return data;
}

// The active job is kept beside the clones so a new run can resume it.
const jobFile = () => path.join(config.workspaceDir, '.panel-job.json');

export async function currentJob() {
  if (!enabled() || !config.workspaceDir) return null;
  return fs.readFile(jobFile(), 'utf8').then(JSON.parse, () => null);
}

export async function saveJob(job) {
  await fs.mkdir(config.workspaceDir, { recursive: true });
  await fs.writeFile(jobFile(), JSON.stringify(job, null, 2), 'utf8');
}

export const clearJob = () => fs.rm(jobFile(), { force: true });

export async function claim() {
  cancelledJob = null;
  return request('claim');
}

export const finish = (job, status, result, prUrl) => request(`jobs/${job.id}/finish`, { status, result: redact(result), prUrl });

/** Send one progress event. A panel outage never breaks the work. */
export async function report(job, event) {
  try {
    const { status } = await request(`jobs/${job.id}/events`, JSON.parse(redact(JSON.stringify(event))), 5000);
    if (status === 'cancelled') cancelledJob = job.id;
  } catch (error) {
    console.error(`Panel event not sent: ${redact(error.message)}`);
  }
}

export function assertNotCancelled(job) {
  if (job && cancelledJob === job.id) {
    throw new Error('The owner cancelled this command in the admin panel. Stop working on it now.');
  }
}
