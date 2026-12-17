/** Used by the laptop's MCP server only. */
import * as apps from '../models/appModel.js';
import * as jobs from '../models/jobModel.js';
import * as events from '../models/eventModel.js';
import { HttpError } from '../utils/httpError.js';
import { toId } from '../utils/validate.js';

/** The job being worked on, or else the oldest queued one. One job at a time. */
export async function claim(req, res) {
  let job = await jobs.findRunning();
  if (job && (await apps.findById(job.app_id)).paused) return res.json({ job: null });
  if (!job) {
    job = await jobs.claimNext(await apps.pausedIds());
    if (!job) return res.json({ job: null });
    await events.add(job.id, { type: 'claimed', to: 'PLANNER', message: 'The laptop picked up the command.' });
  }
  const app = await apps.findById(job.app_id);
  res.json({
    job: { id: job.id, command: job.command },
    app: { id: app.id, name: app.name, repo: app.repo, description: app.description, checklists: app.checklists },
  });
}

async function findJob(req) {
  const job = await jobs.findById(toId(req.params.id));
  if (!job) throw new HttpError(404, 'No such job.');
  return job;
}

export async function addEvent(req, res) {
  const job = await findJob(req);
  await events.add(job.id, req.body);
  res.json({ status: job.status });
}

export async function finish(req, res) {
  const job = await findJob(req);
  const { status, result: raw, prUrl } = req.body;
  if (!['done', 'blocked', 'failed'].includes(status)) throw new HttpError(400, 'Bad status.');
  if (job.status !== 'running') return res.json({ status: job.status });
  const result = String(raw ?? '').slice(0, 4000);
  await jobs.setStatus(job.id, status, { result, prUrl: /^https:\/\//.test(prUrl ?? '') ? String(prUrl).slice(0, 500) : null });
  await events.add(job.id, { type: status, message: result });
  res.json({ status });
}
