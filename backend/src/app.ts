import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import cors, { type CorsOptions } from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import configRoutes from './routes/config.js';
import uploadRoutes from './routes/upload.js';
import downloadRoutes from './routes/download.js';
import infoRoutes from './routes/info.js';
import unlockRoutes from './routes/unlock.js';
import deleteRoutes from './routes/delete.js';
import statusRoutes from './routes/status.js';
import thumbnailRoutes from './routes/thumbnail.js';
import reportRoutes from './routes/report.js';
import adminRoutes from './routes/admin.js';
import { apiLimiter, downloadLimiter, reportLimiter, statusLimiter, unlockLimiter, uploadLimiter } from './middleware/rateLimit.js';
import { prisma } from './database/client.js';
import { env } from './env.js';

const app = express();

app.set('trust proxy', env.TRUST_PROXY);
app.use(helmet());

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // same-origin / curl
    const allowed = env.CORS_ORIGINS;
    if (allowed && allowed.size > 0) return callback(null, allowed.has(origin.toLowerCase()));
    return callback(null, !env.IS_PROD); // no allow-list: open in dev, closed in prod
  },
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['content-type', 'authorization'],
  optionsSuccessStatus: 204,
};
app.use(cors(corsOptions));
app.use(morgan(env.IS_PROD ? 'combined' : 'dev'));

// Only unlock, delete and status take JSON; keep the limit small (status: up to 50 tokens).
app.use(express.json({ limit: '4kb' }));

app.get('/healthz', (_req, res) => {
  res.status(200).send('OK');
});

app.get('/readyz', async (req, res) => {
  try {
    if (req.app.locals?.isDraining) return res.status(503).send('draining');
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).send('ok');
  } catch (err) {
    console.error('DB not reachable:', err);
    res.status(503).send('db not ready');
  }
});

// Rate limiting before route handlers
app.use('/api', apiLimiter);
app.use('/api/status', statusLimiter);
app.use('/api/upload', uploadLimiter);
app.use('/api/file/:token/download', downloadLimiter);
app.use('/api/file/:token/files', downloadLimiter); // per-file downloads
app.use('/api/file/:token/unlock', unlockLimiter);
app.use('/api/file/:token/report', reportLimiter);

app.use('/api', configRoutes);
app.use('/api', uploadRoutes);
app.use('/api', infoRoutes);
app.use('/api', unlockRoutes);
app.use('/api', downloadRoutes);
app.use('/api', deleteRoutes);
app.use('/api', statusRoutes);
app.use('/api', thumbnailRoutes);
app.use('/api', reportRoutes);
app.use('/api', adminRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

// Shape of the errors we inspect (multer errors, body-parser errors, anything else).
type HandlerError =
  | { name?: string; code?: string; message?: string; type?: string; storageErrors?: unknown }
  | null
  | undefined;

// Global error handler
app.use((err: HandlerError, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);

  if (err?.name === 'MulterError') {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    const tooMany = err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE';
    const code = tooBig || err.code === 'INVALID_FILE_TYPE' ? 'INVALID_FILE' : 'BAD_REQUEST';
    const message = tooBig
      ? `A file is too large (max ${Math.round(env.MAX_FILE_SIZE_BYTES / 1024 / 1024)} MB per file)`
      : tooMany
        ? `Too many files (max ${env.MAX_FILES})`
        : err.message || 'Invalid upload';
    return res.status(400).json({ error: { code, message } });
  }
  // A broken multipart body (e.g. "Malformed part header" from the parser) is the client's fault → 400.
  // multer marks errors coming from the upload parser with `storageErrors`.
  if (err && Array.isArray(err.storageErrors)) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Malformed upload' } });
  }
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid request body' } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal Server Error' } });
});

export default app;
