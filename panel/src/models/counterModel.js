/** Small increasing numbers for ids, which the panel and the MCP server use. */
import mongoose from 'mongoose';

const Counter = mongoose.model('Counter', new mongoose.Schema({ _id: String, seq: Number }, { versionKey: false }));

export async function nextId(name) {
  const counter = await Counter.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return counter.seq;
}
