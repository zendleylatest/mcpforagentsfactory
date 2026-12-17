import express from 'express';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errors.js';
import { securityHeaders } from './middleware/requests.js';
import routes from './routes/index.js';

const app = express();
app.disable('x-powered-by');
// A hosting proxy connects from a private address; only then is its X-Forwarded-For believed,
// so login throttling sees the real visitor without any setting.
// Vercel sets X-Forwarded-For itself, so it can be trusted there.
app.set('trust proxy', process.env.VERCEL ? true : ['loopback', 'linklocal', 'uniquelocal']);
app.use(securityHeaders);
app.use('/api', (req, res, next) => (res.set('Cache-Control', 'no-store'), next()));
app.use('/api', express.json({ limit: '100kb' }), routes);
app.use(express.static(env.publicDir));
app.use(errorHandler);
export default app;
