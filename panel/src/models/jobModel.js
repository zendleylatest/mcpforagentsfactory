import mongoose from 'mongoose';
import { now } from '../config/database.js';
import { nextId } from './counterModel.js';

const schema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true },
    app_id: Number,
    command: String,
    status: { type: String, default: 'queued' },
    result: { type: String, default: null },
    pr_url: { type: String, default: null },
    created_at: String,
    updated_at: String,
  },
  { versionKey: false },
);
// The database itself guarantees that only one job runs at a time.
schema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'running' } });
const Job = mongoose.model('Job', schema);
const HIDE = { _id: 0 };

export const findRecent = () => Job.find({}, HIDE).sort({ id: -1 }).limit(100).lean();

export const findById = (id) => Job.findOne({ id }, HIDE).lean();

export const findRunning = () => Job.findOne({ status: 'running' }, HIDE).lean();

/** Mark the oldest queued job as running, skipping the given (paused) apps. */
export async function claimNext(skipAppIds) {
  try {
    return await Job.findOneAndUpdate(
      { status: 'queued', app_id: { $nin: skipAppIds } },
      { $set: { status: 'running', updated_at: now() } },
      { sort: { id: 1 }, returnDocument: 'after', projection: HIDE },
    ).lean();
  } catch (error) {
    if (error.code === 11000) return null; // another request claimed a job first
    throw error;
  }
}

export async function create(appId, command) {
  const id = await nextId('job');
  await Job.create({ id, app_id: appId, command, created_at: now(), updated_at: now() });
  return id;
}

export const setStatus = (id, status, { result = null, prUrl = null } = {}) =>
  Job.updateOne({ id }, { $set: { status, result, pr_url: prUrl, updated_at: now() } });

export const requeue = (id, command) =>
  Job.updateOne({ id }, { $set: { status: 'queued', command, result: null, pr_url: null, updated_at: now() } });
