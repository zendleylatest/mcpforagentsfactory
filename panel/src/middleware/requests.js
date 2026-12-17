import { HttpError } from '../utils/httpError.js';

export function securityHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  next();
}

/** Only JSON may change anything, which also blocks cross-site form posts. */
export function requireJson(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) throw new HttpError(415, 'Send JSON.');
  req.body ??= {};
  next();
}
