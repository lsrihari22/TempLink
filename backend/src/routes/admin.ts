import crypto from 'node:crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../env.js';
import { dismissReports, openReports, removeShare } from '../services/reportService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

function sameSecret(given: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!env.ADMIN_TOKEN) return sendError(res, 404, 'NOT_FOUND', 'Route not found');
  const header = req.get('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!given || !sameSecret(given, env.ADMIN_TOKEN)) {
    return sendError(res, 401, 'UNAUTHORIZED', 'Wrong admin key');
  }
  next();
}

router.use('/admin', requireAdmin);

router.get('/admin/reports', async (_req: Request, res: Response) => {
  return res.status(200).json({ data: { shares: await openReports() } });
});

router.post('/admin/shares/:token/remove', validateTokenParam, async (req: Request, res: Response) => {
  const result = await removeShare(String(req.params.token));
  if (!result.found) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  return res.status(200).json({ data: { token: String(req.params.token), removed: true, resolvedReports: result.resolved, failedFiles: result.failedFiles } });
});

router.post('/admin/shares/:token/dismiss', validateTokenParam, async (req: Request, res: Response) => {
  const result = await dismissReports(String(req.params.token));
  if (!result.found) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  if (result.removed) return sendGone(res, 'removed');
  return res.status(200).json({ data: { token: String(req.params.token), dismissed: true, resolvedReports: result.resolved } });
});

export default router;
