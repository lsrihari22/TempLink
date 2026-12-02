import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { get, previewAvailable, statusOf } from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { verifyTicket } from '../utils/ticket.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

const CONTENT_TYPE: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// GET /api/file/:token/thumbnails/:fileId[?ticket]  →  the file's small preview picture
// Never counts as a download: it is a ~480 px picture made by the uploader's browser, not the file.
// Same access rules as the file itself: the link must be live, password shares need an unlock ticket,
// and a used-up file has no preview any more. (Not under /files/…, so it doesn't use the download rate limit.)
router.get('/file/:token/thumbnails/:fileId', validateTokenParam, async (req: Request, res: Response) => {
  const token = String(req.params.token);
  const share = await get(token);
  if (!share) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  const status = statusOf(share);
  if (status !== 'active') return sendGone(res, status);
  if (share.passwordHash && !verifyTicket(req.query.ticket, token)) {
    return sendError(res, 401, 'PASSWORD_REQUIRED', 'This file is password protected');
  }

  const file = share.files.find((f) => f.id === String(req.params.fileId));
  if (!file || !file.thumbnailKey || !previewAvailable(share, file)) {
    return sendError(res, 404, 'NOT_FOUND', 'No preview for this file');
  }
  const st = await storageService.stat(file.thumbnailKey);
  if (!st.exists) return sendError(res, 404, 'NOT_FOUND', 'No preview for this file');

  res.setHeader('Content-Type', CONTENT_TYPE[path.extname(file.thumbnailKey)] ?? 'application/octet-stream');
  res.setHeader('Content-Length', String(st.size));
  // Private: never stored by shared caches. A few minutes in the browser is fine (it's only a preview).
  res.setHeader('Cache-Control', 'private, max-age=300');
  // helmet's default (same-origin) would block <img> when the API runs on another origin than the page.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  const stream = storageService.getStream(file.thumbnailKey);
  stream.on('error', () => (res.headersSent ? res.destroy() : sendError(res, 500, 'INTERNAL', 'Could not read preview')));
  stream.pipe(res);
});

export default router;
