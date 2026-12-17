/** Vercel function: every /api/* request lands here (see vercel.json). */
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';

let ready; // one connection per warm instance

export default async function handler(req, res) {
  try {
    ready ??= connectDatabase();
    await ready;
  } catch (error) {
    ready = undefined;
    console.error(`Cannot connect to MongoDB (${error.name}). Check MONGODB_URI and Atlas Network Access.`);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'Database unavailable.' }));
  }
  return app(req, res);
}
