import type { Response } from 'express';
import type { FileStatus } from '../services/fileService.js';

export function sendError(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

/** 410 body for a file that can no longer be used. */
export function sendGone(res: Response, status: Exclude<FileStatus, 'active'>) {
  switch (status) {
    case 'deleted':
      return sendError(res, 410, 'DELETED', 'File has been deleted');
    case 'expired':
      return sendError(res, 410, 'EXPIRED', 'File has expired');
    case 'exhausted':
      return sendError(res, 410, 'LIMIT_REACHED', 'File download limit reached');
    case 'burned':
      return sendError(res, 410, 'BURNED', 'This link was burned after its one download');
    case 'removed':
      return sendError(res, 410, 'REMOVED', 'This link was removed because it broke the rules');
  }
}
