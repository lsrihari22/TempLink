import express from 'express';
import type { Request, Response } from 'express';
import { get, statusOf } from '../services/fileService.js';
import { addReport, MAX_REPORT_DETAILS_LENGTH, REPORT_REASONS, type ReportReason } from '../services/reportService.js';
import { cleanMultilineText, validateTokenParam } from '../middleware/validation.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

router.post('/file/:token/report', validateTokenParam, async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { reason?: unknown; details?: unknown };
  if (typeof body.reason !== 'string' || !(REPORT_REASONS as readonly string[]).includes(body.reason)) {
    return sendError(res, 400, 'BAD_REQUEST', `reason must be one of: ${REPORT_REASONS.join(', ')}`);
  }
  if (body.details !== undefined && body.details !== null && typeof body.details !== 'string') {
    return sendError(res, 400, 'BAD_REQUEST', 'details must be text');
  }
  const details = typeof body.details === 'string' ? cleanMultilineText(body.details) : '';
  if (details.length > MAX_REPORT_DETAILS_LENGTH) {
    return sendError(res, 400, 'BAD_REQUEST', `details can be at most ${MAX_REPORT_DETAILS_LENGTH} characters`);
  }

  const share = await get(String(req.params.token));
  if (!share) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  const status = statusOf(share);
  if (status !== 'active') return sendGone(res, status);

  await addReport(share.id, body.reason as ReportReason, details || null);
  return res.status(201).json({ data: { token: share.token, reported: true } });
});

export default router;
