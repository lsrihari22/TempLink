import fs from 'node:fs';
import express from 'express';
import type { Request, Response } from 'express';
import { fileTypeFromFile } from 'file-type';
import { THUMBNAIL_TYPES, uploadFields } from '../middleware/upload.js';
import { resolveFileType } from '../middleware/fileType.js';
import { discardUploadedFiles, uploadedFiles, uploadedThumbnails } from '../middleware/uploadedFiles.js';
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

/** A preview picture is small by design (the browser makes ~480 px JPEGs of ~20–60 KB). */
export const MAX_THUMBNAIL_BYTES = 256 * 1024;
const THUMBNAIL_EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
export const ENCRYPTION_OVERHEAD_BYTES = 28;

type CheckedThumbnail = { path: string; ext: string };

/**
 * Preview pictures come from the uploader's browser, so check them like any other upload: each one's
 * name says which file it belongs to ("0", "1.jpg" …), at most one per file, small, and really an image
 * (the bytes are inspected – the claimed type is not trusted).
 */
async function checkThumbnails(
  thumbs: Express.Multer.File[],
  fileCount: number,
  encrypted = false,
): Promise<{ ok: true; thumbnails: Map<number, CheckedThumbnail> } | { ok: false; message: string }> {
  const out = new Map<number, CheckedThumbnail>();
  for (const t of thumbs) {
    const match = /^(\d{1,2})(\.[a-z]{3,4})?$/i.exec(t.originalname || '');
    const index = match ? Number(match[1]) : NaN;
    if (!Number.isInteger(index) || index >= fileCount || out.has(index)) {
      return { ok: false, message: 'Invalid preview image (it must name the file it belongs to)' };
    }
    const maxBytes = encrypted ? MAX_THUMBNAIL_BYTES + ENCRYPTION_OVERHEAD_BYTES : MAX_THUMBNAIL_BYTES;
    if (t.size > maxBytes) return { ok: false, message: 'Preview image too large' };
    if (encrypted) {
      out.set(index, { path: t.path, ext: '.bin' });
      continue;
    }
    const mime = (await fileTypeFromFile(t.path).catch(() => undefined))?.mime;
    const ext = mime && THUMBNAIL_TYPES.has(mime) ? THUMBNAIL_EXT[mime] : undefined;
    if (!ext) return { ok: false, message: 'Invalid preview image' };
    out.set(index, { path: t.path, ext });
  }
  return { ok: true, thumbnails: out };
}

// POST /api/upload  multipart: files (1..MAX_FILES, repeatable field), maxDownloads?, password?,
//                              expiresAt? | expiresInHours?, senderName?, fileDescriptions? (JSON array),
//                              burnAfterReading? ("true": one download destroys the link),
//                              thumbnails? (preview pictures, file name = index of their file: "0.jpg")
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

  // Server-wide storage cap: checked after the upload arrived (the temporary copies are removed again).
  // Two uploads at the same moment can both pass and overshoot by one upload at most – acceptable.
  if (env.MAX_STORAGE_BYTES > 0 && (await fileService.storedBytes()) + totalSize > env.MAX_STORAGE_BYTES) {
    discardUploadedFiles(req);
    return sendError(res, 507, 'STORAGE_FULL', 'The server is out of space for new uploads right now');
  }

  const validated = (res.locals.validatedUpload ?? {}) as ValidatedUpload;
  if (validated.descriptions && validated.descriptions.length > files.length) {
    discardUploadedFiles(req);
    return sendError(res, 400, 'BAD_REQUEST', 'More file descriptions than files');
  }
  // Real types from the files' bytes where recognisable (see resolveFileType), in upload order.
  const mimeTypes = (res.locals.mimeTypes as string[] | undefined) ?? files.map((f) => f.mimetype);
  const savedKeys: string[] = [];

  let thumbnails: Map<number, CheckedThumbnail>;
  if (validated.burnAfterReading) {
    // A burn link stays completely private until its one download: no previews, even if a client sent some.
    for (const t of uploadedThumbnails(req)) fs.promises.unlink(t.path).catch(() => {});
    thumbnails = new Map();
  } else {
    const checked = await checkThumbnails(uploadedThumbnails(req), files.length, validated.encrypted);
    if (!checked.ok) {
      discardUploadedFiles(req);
      return sendError(res, 400, 'INVALID_FILE', checked.message);
    }
    thumbnails = checked.thumbnails;
  }

  try {
    const passwordHash = validated.password ? await hashPassword(validated.password) : null;
    const token = generateToken();
    const deleteKey = generateDeleteKey(); // returned once; only its hash is stored

    const newFiles: fileService.NewShareFile[] = [];
    for (const [index, f] of files.entries()) {
      const originalName = validated.encrypted ? `file-${index + 1}.bin` : f.originalname;
      const saved = await storageService.saveFromDisk(f.path, { token, originalName, index });
      savedKeys.push(saved.storageKey);
      const thumb = thumbnails.get(index);
      let thumbnailKey: string | null = null;
      if (thumb) {
        const savedThumb = await storageService.saveFromDisk(thumb.path, {
          token,
          originalName: `preview${thumb.ext}`,
          index,
          variant: 'thumb',
        });
        savedKeys.push(savedThumb.storageKey);
        thumbnailKey = savedThumb.storageKey;
      }
      newFiles.push({
        originalName,
        mimeType: validated.encrypted ? 'application/octet-stream' : mimeTypes[index],
        size: saved.size ?? f.size,
        storageKey: saved.storageKey,
        description: validated.descriptions?.[index] ?? null,
        thumbnailKey,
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
      encryptedManifest: validated.encryptedManifest ?? null,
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
          hasPreview: f.thumbnailKey !== null,
        })),
        totalSize: share.files.reduce((sum, f) => sum + f.size, 0),
        expiresAt: share.expiresAt,
        maxDownloads: share.maxDownloads,
        passwordProtected: share.passwordHash !== null,
        senderName: share.senderName,
        burnAfterReading: share.burnAfterReading,
        encrypted: share.encryptedManifest !== null,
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
