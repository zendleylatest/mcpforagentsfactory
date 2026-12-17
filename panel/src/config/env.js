import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { ADMIN_PASSWORD = '', SESSION_SECRET = '', AGENT_KEY = '', MONGODB_URI = '' } = process.env;

// Fail closed: the panel never starts with weak or missing secrets.
if (ADMIN_PASSWORD.length < 12 || SESSION_SECRET.length < 32 || AGENT_KEY.length < 32) {
  throw new Error('Set ADMIN_PASSWORD (12+), SESSION_SECRET (32+) and AGENT_KEY (32+). Run "npm run setup" for a .env file.');
}

if (!/^mongodb(\+srv)?:\/\//.test(MONGODB_URI)) {
  throw new Error('Set MONGODB_URI in panel/.env to your MongoDB Atlas connection string.');
}

export const env = {
  mongoUri: MONGODB_URI,
  dbName: process.env.MONGODB_DB || 'agents_factory',
  adminPassword: ADMIN_PASSWORD,
  sessionSecret: SESSION_SECRET,
  agentKey: AGENT_KEY,
  port: Number(process.env.PORT || 8080),
  publicDir: path.join(root, 'public'),
};
