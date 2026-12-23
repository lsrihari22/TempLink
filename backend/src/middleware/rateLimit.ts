import rateLimit from 'express-rate-limit';
import type { Request, Response } from 'express';
import { env } from '../env.js';

const WINDOW_MS = 15 * 60 * 1000;

function makeHandler(code: string, message: string) {
  return (_req: Request, res: Response) => {
    res.status(429).json({ error: { code, message } });
  };
}

// NOTE: the default store is in-memory (per process). Swap in a Redis store before running
// more than one instance.
const common = { windowMs: WINDOW_MS, standardHeaders: true, legacyHeaders: false } as const;

export const apiLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_API,
  skip: (req: Request) => req.path === '/status',
  handler: makeHandler('RATE_LIMITED', 'Too many requests, please try again later.'),
});

export const statusLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_STATUS,
  handler: makeHandler('RATE_LIMITED', 'Too many status requests, please try again later.'),
});

export const uploadLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_UPLOAD,
  handler: makeHandler('RATE_LIMITED', 'Too many upload requests, please try again later.'),
});

export const downloadLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_DOWNLOAD,
  handler: makeHandler('RATE_LIMITED', 'Too many download requests, please try again later.'),
});

export const reportLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_REPORT,
  handler: makeHandler('RATE_LIMITED', 'Too many reports, please try again later.'),
});

// Password guessing is limited per client *and* per token, so one attacker cannot hammer a
// single file and cannot lock out everyone else's access to it either.
export const unlockLimiter = rateLimit({
  ...common,
  limit: env.RATE_LIMIT_UNLOCK,
  keyGenerator: (req: Request) => `${req.ip}:${String(req.params?.token ?? '')}`,
  validate: { keyGeneratorIpFallback: false },
  handler: makeHandler('RATE_LIMITED', 'Too many password attempts, please try again later.'),
});
