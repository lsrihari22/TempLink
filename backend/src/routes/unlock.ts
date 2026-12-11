import express from 'express';
import type { Request, Response } from 'express';
import { get, toInfo } from '../services/fileService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { verifyPassword } from '../utils/password.js';
import { createTicket } from '../utils/ticket.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

// POST /api/file/:token/unlock  { password }
// Returns a short-lived ticket that must be passed as ?ticket= to the download endpoint.
router.post('/file/:token/unlock', validateTokenParam, async (req: Request, res: Response) => {
  const token = String(req.params.token);
  const password = (req.body as { password?: unknown } | undefined)?.password;
  if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return sendError(res, 400, 'BAD_REQUEST', 'password is required');
  }

  const record = await get(token);
  if (!record) return sendError(res, 404, 'NOT_FOUND', 'File not found');

  const info = toInfo(record);
  if (info.status !== 'active') return sendGone(res, info.status);
  if (!record.passwordHash) {
    return sendError(res, 400, 'BAD_REQUEST', 'This file is not password protected');
  }

  const ok = await verifyPassword(password, record.passwordHash);
  if (!ok) return sendError(res, 401, 'INVALID_PASSWORD', 'Incorrect password');

  const { ticket, expiresAt } = createTicket(token);
  return res.status(200).json({ data: { ticket, ticketExpiresAt: expiresAt, share: info } });
});

export default router;
