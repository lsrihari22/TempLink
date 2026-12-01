import express from 'express';
import type { Request, Response } from 'express';
import { get, toInfo } from '../services/fileService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

// GET /api/file/:token/info
// Password-protected files only reveal their status until unlocked (name and size can be sensitive).
router.get('/file/:token/info', validateTokenParam, async (req: Request, res: Response) => {
  const record = await get(String(req.params.token));
  if (!record) return sendError(res, 404, 'NOT_FOUND', 'File not found');

  const info = toInfo(record);
  if (info.status !== 'active') return sendGone(res, info.status);

  if (info.passwordProtected) {
    return res.status(200).json({
      data: { ...info, originalName: null, mimeType: null, size: null },
    });
  }
  return res.status(200).json({ data: info });
});

export default router;
