import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export const SESSION_SECONDS = 12 * 60 * 60;

const hmac = (text) => createHmac('sha256', env.sessionSecret).update(text).digest();

/** Compare through a keyed hash, so timing says nothing about the secret. */
export const same = (a, b) => timingSafeEqual(hmac(`cmp:${a}`), hmac(`cmp:${b}`));

export function createSession() {
  const expires = Date.now() + SESSION_SECONDS * 1000;
  return `${expires}.${hmac(`session:${expires}`).toString('hex')}`;
}

export function validSession(cookieHeader = '') {
  const token = cookieHeader.match(/(?:^|;\s*)session=(\d+)\.([0-9a-f]{64})/);
  if (!token || Number(token[1]) < Date.now()) return false;
  return same(token[2], hmac(`session:${token[1]}`).toString('hex'));
}

export const sessionCookie = (value, maxAge) =>
  `session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
