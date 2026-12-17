import mongoose from 'mongoose';
import { now } from '../config/database.js';
import { nextId } from './counterModel.js';

const schema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true },
    job_id: Number,
    type: String,
    from: String,
    to: String,
    stage: String,
    message: String,
    data: mongoose.Schema.Types.Mixed,
    at: String,
  },
  { versionKey: false },
);
schema.index({ job_id: 1, id: 1 });
const Event = mongoose.model('Event', schema);

const clip = (value, max) => (value ? String(value).slice(0, max) : null);
const small = (data) => (data && JSON.stringify(data).length <= 20_000 ? data : null);

export async function add(jobId, event) {
  await Event.create({
    id: await nextId('event'),
    job_id: jobId,
    type: String(event.type ?? 'info').slice(0, 30),
    from: clip(event.from, 20),
    to: clip(event.to, 20),
    stage: clip(event.stage, 20),
    message: String(event.message ?? '').slice(0, 2000),
    data: small(event.data),
    at: now(),
  });
}

export const findAfter = (jobId, after) =>
  Event.find({ job_id: jobId, id: { $gt: after } }, { _id: 0 }).sort({ id: 1 }).limit(500).lean();
