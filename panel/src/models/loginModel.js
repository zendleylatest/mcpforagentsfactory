import mongoose from 'mongoose';

const WINDOW_SECONDS = 15 * 60;

const schema = new mongoose.Schema(
  { ip: { type: String, index: true }, at: { type: Date, expires: WINDOW_SECONDS } },
  { versionKey: false },
);
const LoginFailure = mongoose.model('LoginFailure', schema);

export const recentFailures = (ip) =>
  LoginFailure.countDocuments({ ip, at: { $gte: new Date(Date.now() - WINDOW_SECONDS * 1000) } });

export const recordFailure = (ip) => LoginFailure.create({ ip, at: new Date() });
