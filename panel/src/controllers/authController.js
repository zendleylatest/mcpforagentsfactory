import { env } from '../config/env.js';
import * as logins from '../models/loginModel.js';
import { HttpError } from '../utils/httpError.js';
import { SESSION_SECONDS, createSession, same, sessionCookie } from '../utils/security.js';

const MAX_FAILURES = 5;

export async function login(req, res) {
  if ((await logins.recentFailures(req.ip)) >= MAX_FAILURES) {
    throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  }
  if (!same(String(req.body.password ?? ''), env.adminPassword)) {
    await logins.recordFailure(req.ip);
    throw new HttpError(401, 'Wrong password.');
  }
  res.set('Set-Cookie', sessionCookie(createSession(), SESSION_SECONDS)).json({ ok: true });
}

export function logout(req, res) {
  res.set('Set-Cookie', sessionCookie('', 0)).json({ ok: true });
}
