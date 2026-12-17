import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';
import { same, validSession } from '../utils/security.js';

export function requireOwner(req, res, next) {
  if (!validSession(req.headers.cookie)) throw new HttpError(401, 'Sign in first.');
  next();
}

export function requireAgent(req, res, next) {
  const key = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  if (!same(key, env.agentKey)) throw new HttpError(401, 'Bad agent key.');
  next();
}
