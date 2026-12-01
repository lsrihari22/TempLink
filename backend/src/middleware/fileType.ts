import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { fileTypeFromFile } from 'file-type';
import { env } from '../env.js';
import { sendError } from '../utils/http.js';

/**
 * Allow-list check (ALLOWED_MIME / ALLOWED_EXTS in .env). An unset list allows everything.
 * Used twice: early on the browser's *claimed* type (cheap, before the upload is saved), and again
 * on the *detected* type after the bytes are on disk.
 */
export function isAllowedType(
  mime: string,
  ext: string,
  mimeSet: Set<string> | null = env.ALLOWED_MIME_SET,
  extSet: Set<string> | null = env.ALLOWED_EXT_SET,
): boolean {
  const mimeOk = !mimeSet || mimeSet.has(mime.toLowerCase());
  const extOk = !extSet || extSet.has(ext.toLowerCase());
  return mimeOk && extOk;
}

/**
 * The MIME type sent by the browser is only a claim (anyone can label an .exe "application/pdf").
 * After multer saved the upload, read its first bytes ("magic numbers") to find the real type.
 * Recognised binary formats (images, PDF, zip, executables…) use the detected type. Text formats
 * (txt, csv, json, html…) have no signature, so the claim is kept for them.
 * The result is stored in res.locals.mimeType for the upload route.
 */
export async function resolveFileType(req: Request, res: Response, next: NextFunction) {
  const f = req.file;
  if (!f) return next();

  const detected = await fileTypeFromFile(f.path).catch(() => undefined);
  const mime = (detected?.mime ?? f.mimetype ?? 'application/octet-stream').toLowerCase();

  if (!isAllowedType(mime, path.extname(f.originalname || ''))) {
    fs.promises.unlink(f.path).catch(() => {});
    return sendError(res, 400, 'INVALID_FILE', 'File type not allowed');
  }

  res.locals.mimeType = mime;
  next();
}
