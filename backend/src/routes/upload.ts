import fs from 'node:fs';
import express from 'express';
import type { Request, Response } from 'express';
import upload from '../middleware/upload.js';
import { resolveFileType } from '../middleware/fileType.js';
import { validateUploadOptions, type ValidatedUpload } from '../middleware/validation.js';
import { generateToken } from '../utils/token.js';
import { hashPassword } from '../utils/password.js';
import { generateDeleteKey, hashDeleteKey } from '../utils/deleteKey.js';
import * as fileService from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { env } from '../env.js';
import { sendError } from '../utils/http.js';

const router = express.Router();

router.post('/upload', upload.single('file'), validateUploadOptions, resolveFileType, async (req: Request, res: Response) => {
  const f = req.file;
  if (!f) {
    return sendError(res, 400, 'BAD_REQUEST', 'No file uploaded');
  }
  const validated = (res.locals.validatedUpload ?? {}) as ValidatedUpload;
  // Real type from the file's bytes when recognisable, else the browser's claim (see resolveFileType).
  const mimeType = (res.locals.mimeType as string | undefined) ?? f.mimetype;
  let storageKey: string | null = null;

  try {
    const passwordHash = validated.password ? await hashPassword(validated.password) : null;
    const token = generateToken();
    const deleteKey = generateDeleteKey(); // returned once; only its hash is stored

    const saved = await storageService.saveFromDisk(f.path, {
      token,
      originalName: f.originalname,
      mimeType,
    });
    storageKey = saved.storageKey;

    const record = await fileService.create({
      token,
      storageKey: saved.storageKey,
      originalName: f.originalname,
      mimeType,
      size: saved.size ?? f.size,
      expiresAt: validated.expiresAt,
      maxDownloads: validated.maxDownloads,
      passwordHash,
      deleteKeyHash: hashDeleteKey(deleteKey),
    });

    const relative = { info: `/api/file/${token}/info`, download: `/api/file/${token}/download` };
    const absolute = env.PUBLIC_BASE_URL
      ? { info: `${env.PUBLIC_BASE_URL}${relative.info}`, download: `${env.PUBLIC_BASE_URL}${relative.download}` }
      : undefined;

    return res.status(200).json({
      data: {
        token,
        links: { relative, absolute },
        file: { originalName: f.originalname, mimeType, size: record.size },
        expiresAt: record.expiresAt,
        maxDownloads: record.maxDownloads,
        passwordProtected: record.passwordHash !== null,
        deleteKey,
      },
    });
  } catch (err) {
    // Don't leave orphaned blobs behind if anything after multer failed.
    if (storageKey) await storageService.delete(storageKey).catch(() => {});
    else await fs.promises.unlink(f.path).catch(() => {});
    throw err; // Express 5 forwards rejected async handlers to the error middleware
  }
});

export default router;
