import * as apps from '../models/appModel.js';
import * as jobs from '../models/jobModel.js';
import * as events from '../models/eventModel.js';
import { HttpError } from '../utils/httpError.js';
import { text, toId } from '../utils/validate.js';

const ACTIVE = ['queued', 'running'];

async function findJob(req) {
  const job = await jobs.findById(toId(req.params.id));
  if (!job) throw new HttpError(404, 'No such job.');
  return job;
}

export async function list(req, res) {
  const recent = await jobs.findRecent();
  const names = new Map((await apps.findByIds(recent.map((job) => job.app_id))).map((app) => [app.id, app.name]));
  res.json(recent.map((job) => ({ ...job, app_name: names.get(job.app_id) ?? '' })));
}

export async function create(req, res) {
  const command = text(req.body.command, 'Command', 5000, { min: 5 });
  const appId = toId(req.body.appId);
  if (!(await apps.findById(appId))) throw new HttpError(400, 'Choose an app.');
  res.status(201).json({ id: await jobs.create(appId, command) });
}

export async function cancel(req, res) {
  const job = await findJob(req);
  if (!ACTIVE.includes(job.status)) throw new HttpError(409, 'That job already ended.');
  await jobs.setStatus(job.id, 'cancelled');
  await events.add(job.id, { type: 'cancelled', message: 'Cancelled by the owner.' });
  res.json({ ok: true });
}

export async function requeue(req, res) {
  const job = await findJob(req);
  if (ACTIVE.includes(job.status)) throw new HttpError(409, 'That job is still active.');
  const note = text(req.body.note, 'Note', 2000);
  await jobs.requeue(job.id, note ? `${job.command}\n\nOwner note: ${note}` : job.command);
  await events.add(job.id, { type: 'requeued', message: note || 'Queued again.' });
  res.json({ ok: true });
}
