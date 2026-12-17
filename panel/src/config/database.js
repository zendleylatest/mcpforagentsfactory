/** MongoDB (Atlas or any server) through Mongoose. */
import mongoose from 'mongoose';
import { env } from './env.js';

mongoose.set('strictQuery', true);

export const connectDatabase = () =>
  mongoose.connect(env.mongoUri, { dbName: env.dbName, serverSelectionTimeoutMS: 15_000 });

export const disconnectDatabase = () => mongoose.disconnect();

export const now = () => new Date().toISOString();
