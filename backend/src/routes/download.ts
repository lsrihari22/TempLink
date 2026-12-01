import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { consumeDownload, get, markDeleted, releaseDownload, statusOf } from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { verifyTicket } from '../utils/ticket.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

function contentDisposition(originalName: string): string {
  const base = path.basename(originalName).replace(/[\r\n\t\0]+/g, '') || 'download';
  const ascii = base.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(base).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

router.get('/file/:token/download', validateTokenParam, async (req: Request, res: Response) => {
  const token = String(req.params.token);

  const row = await get(token);
  if (!row) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  const status = statusOf(row);
  if (status !== 'active') return sendGone(res, status);

  if (row.passwordHash && !verifyTicket(req.query.ticket, token)) {
    return sendError(res, 401, 'PASSWORD_REQUIRED', 'This file is password protected');
  }

  // Check the blob exists *before* spending a download.
  const st = await storageService.stat(row.storageKey);
  if (!st.exists) {
    await markDeleted(token).catch(() => {});
    return sendError(res, 410, 'DELETED', 'File is no longer available');
  }

  const result = await consumeDownload(token);
  if (!result) {
    // Lost a race with another request (last download taken, or it just expired).
    const fresh = await get(token);
    const s = fresh ? statusOf(fresh) : 'deleted';
    return sendGone(res, s === 'active' ? 'exhausted' : s);
  }

  const { record, shouldDelete } = result;
  res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
  res.setHeader('Content-Length', String(st.size ?? record.size));
  res.setHeader('Content-Disposition', contentDisposition(record.originalName));
  res.setHeader('Cache-Control', 'no-store');

  const stream = storageService.getStream(record.storageKey);
  let refunded = false;

  stream.on('error', (err) => {
    console.error('Stream error:', err);
    // Server-side failure: give the download back. (A client that simply disconnects keeps it spent.)
    if (!refunded) {
      refunded = true;
      releaseDownload(token).catch((e) => console.error('releaseDownload failed:', e));
    }
    if (!res.headersSent) {
      res.removeHeader('Content-Type');
      res.removeHeader('Content-Length');
      res.removeHeader('Content-Disposition');
      sendError(res, 500, 'INTERNAL', 'Could not read file');
    } else {
      res.destroy();
    }
  });

  res.on('finish', () => {
    if (!shouldDelete) return;
    storageService.delete(record.storageKey).catch((e) => console.error('blob delete failed:', e));
    markDeleted(token).catch((e) => console.error('markDeleted failed:', e));
  });

  stream.pipe(res);
});

export default router;
