import express from 'express';
import type { Request, Response } from 'express';
import { uploadFields } from '../middleware/upload.js';
import { resolveFileType } from '../middleware/fileType.js';
import { discardUploadedFiles, uploadedFiles } from '../middleware/uploadedFiles.js';
import { validateUploadOptions, type ValidatedUpload } from '../middleware/validation.js';
import { generateToken } from '../utils/token.js';
import { hashPassword } from '../utils/password.js';
import { generateDeleteKey, hashDeleteKey } from '../utils/deleteKey.js';
import * as fileService from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { env } from '../env.js';
import { sendError } from '../utils/http.js';

const router = express.Router();

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

// POST /api/upload  multipart: files (1..MAX_FILES, repeatable field), maxDownloads?, password?,
//                              expiresAt? | expiresInHours?, senderName?, fileDescriptions? (JSON array),
//                              burnAfterReading? ("true": one download destroys the link)
// All files go behind ONE link (a "share").
router.post('/upload', uploadFields, validateUploadOptions, resolveFileType, async (req: Request, res: Response) => {
  const files = uploadedFiles(req);
  if (files.length === 0) {
    return sendError(res, 400, 'BAD_REQUEST', 'No file uploaded');
  }
  const totalSize = files.reduce((sum, f) => sum + f.size, 0);
  if (totalSize > env.MAX_TOTAL_SIZE_BYTES) {
    discardUploadedFiles(req);
    return sendError(res, 400, 'INVALID_FILE', `Files are too large together (max ${mb(env.MAX_TOTAL_SIZE_BYTES)} MB in total)`);
  }

  const validated = (res.locals.validatedUpload ?? {}) as ValidatedUpload;
  if (validated.descriptions && validated.descriptions.length > files.length) {
    discardUploadedFiles(req);
    return sendError(res, 400, 'BAD_REQUEST', 'More file descriptions than files');
  }
  // Real types from the files' bytes where recognisable (see resolveFileType), in upload order.
  const mimeTypes = (res.locals.mimeTypes as string[] | undefined) ?? files.map((f) => f.mimetype);
  const savedKeys: string[] = [];

  try {
    const passwordHash = validated.password ? await hashPassword(validated.password) : null;
    const token = generateToken();
    const deleteKey = generateDeleteKey(); // returned once; only its hash is stored

    const newFiles: fileService.NewShareFile[] = [];
    for (const [index, f] of files.entries()) {
      const saved = await storageService.saveFromDisk(f.path, { token, originalName: f.originalname, index });
      savedKeys.push(saved.storageKey);
      newFiles.push({
        originalName: f.originalname,
        mimeType: mimeTypes[index],
        size: saved.size ?? f.size,
        storageKey: saved.storageKey,
        description: validated.descriptions?.[index] ?? null,
      });
    }

    const share = await fileService.create({
      token,
      files: newFiles,
      expiresAt: validated.expiresAt,
      maxDownloads: validated.maxDownloads,
      passwordHash,
      deleteKeyHash: hashDeleteKey(deleteKey),
      senderName: validated.senderName,
      burnAfterReading: validated.burnAfterReading,
    });

    const relative = { info: `/api/file/${token}/info`, download: `/api/file/${token}/download` };
    const absolute = env.PUBLIC_BASE_URL
      ? { info: `${env.PUBLIC_BASE_URL}${relative.info}`, download: `${env.PUBLIC_BASE_URL}${relative.download}` }
      : undefined;

    return res.status(200).json({
      data: {
        token,
        links: { relative, absolute },
        files: share.files.map((f) => ({
          id: f.id,
          originalName: f.originalName,
          mimeType: f.mimeType,
          size: f.size,
          description: f.description,
        })),
        totalSize: share.files.reduce((sum, f) => sum + f.size, 0),
        expiresAt: share.expiresAt,
        maxDownloads: share.maxDownloads,
        passwordProtected: share.passwordHash !== null,
        senderName: share.senderName,
        burnAfterReading: share.burnAfterReading,
        deleteKey,
      },
    });
  } catch (err) {
    // Don't leave orphaned blobs behind: remove what was already moved, and any tmp files left.
    await Promise.all(savedKeys.map((key) => storageService.delete(key).catch(() => {})));
    discardUploadedFiles(req);
    throw err; // Express 5 forwards rejected async handlers to the error middleware
  }
});

export default router;
