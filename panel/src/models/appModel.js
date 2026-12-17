import mongoose from 'mongoose';
import { now } from '../config/database.js';
import { nextId } from './counterModel.js';

const schema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true },
    name: String,
    repo: String,
    description: { type: String, default: '' },
    checklists: { plan: [String], design: [String], develop: [String], test: [String] },
    paused: { type: Boolean, default: false },
    created_at: String,
  },
  { versionKey: false },
);
const App = mongoose.model('App', schema);
const HIDE = { _id: 0 };

export const findAll = () => App.find({}, HIDE).sort({ id: -1 }).lean();

export const findById = (id) => App.findOne({ id }, HIDE).lean();

export const findByIds = (ids) => App.find({ id: { $in: ids } }, HIDE).lean();

export const pausedIds = async () => (await App.find({ paused: true }, { id: 1 }).lean()).map((app) => app.id);

export async function create(fields) {
  const id = await nextId('app');
  await App.create({ ...fields, id, created_at: now() });
  return id;
}

export const update = (id, fields) => App.updateOne({ id }, { $set: fields });

export const setPaused = (id, paused) => App.updateOne({ id }, { $set: { paused } });
