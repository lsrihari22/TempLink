import express from 'express';
import type { Request, Response } from 'express';
import { blobKeys, get, markDeleted } from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { verifyDeleteKey } from '../utils/deleteKey.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

// DELETE /api/file/:token  { deleteKey }
// Lets the uploader remove a file early. Works even if the file already expired or hit its limit.
router.delete('/file/:token', validateTokenParam, async (req: Request, res: Response) => {
  const token = String(req.params.token);
  const deleteKey = (req.body as { deleteKey?: unknown } | undefined)?.deleteKey;

  const record = await get(token);
  if (!record) return sendError(res, 404, 'NOT_FOUND', 'File not found');
  if (record.isDeleted) return sendGone(res, 'deleted');
  if (!verifyDeleteKey(deleteKey, record.deleteKeyHash)) {
    return sendError(res, 403, 'FORBIDDEN', 'Invalid delete key');
  }

  // Kill the link first; the bytes go next. If removing the bytes fails, the link is still dead and
  // the cleanup job's purge step deletes the blob again later.
  await markDeleted(token);
  for (const key of record.files.flatMap(blobKeys)) {
    await storageService.delete(key).catch((e) => console.error('blob delete failed:', e));
  }

  return res.status(200).json({ data: { token, deleted: true } });
});

export default router;
