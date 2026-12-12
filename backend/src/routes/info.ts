import express from 'express';
import type { Request, Response } from 'express';
import { get, toInfo } from '../services/fileService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { sendError, sendGone } from '../utils/http.js';
import { verifyTicket } from '../utils/ticket.js';

const router = express.Router();

// GET /api/file/:token/info[?ticket]
// Password-protected shares only reveal status, counts and the sender's name until unlocked (file names
// and sizes can be sensitive; the sender's name helps the recipient know whom to ask for the password).
router.get('/file/:token/info', validateTokenParam, async (req: Request, res: Response) => {
  const record = await get(String(req.params.token));
  if (!record) return sendError(res, 404, 'NOT_FOUND', 'File not found');

  const info = toInfo(record);
  if (info.status !== 'active') return sendGone(res, info.status);

  // A valid unlock ticket (from POST /unlock) shows the details again, e.g. fresh counts after a download.
  if (info.passwordProtected && !verifyTicket(req.query.ticket, String(req.params.token))) {
    return res.status(200).json({
      data: { ...info, files: [], totalSize: null, encryptedManifest: null },
    });
  }
  return res.status(200).json({ data: info });
});

export default router;
