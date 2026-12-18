import mongoose from 'mongoose';
import { DEFAULT_CHECKLISTS } from '../config/defaultChecklists.js';

const schema = new mongoose.Schema(
  { _id: String, checklists: { plan: [String], design: [String], develop: [String], test: [String] } },
  { versionKey: false },
);
const Template = mongoose.model('Template', schema);

export async function getChecklists() {
  const saved = await Template.findById('default').lean();
  return saved?.checklists ?? DEFAULT_CHECKLISTS;
}

export const saveChecklists = (checklists) =>
  Template.updateOne({ _id: 'default' }, { $set: { checklists } }, { upsert: true });

export const resetChecklists = () => Template.deleteOne({ _id: 'default' });
