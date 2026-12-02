import fs from 'node:fs';
import type { Request } from 'express';

/**
 * All files multer accepted for this request, in the order they were sent.
 * Uploads use the field "files" (repeatable); the older single field "file" still works.
 */
export function uploadedFiles(req: Request): Express.Multer.File[] {
  const f = req.files;
  if (!f) return req.file ? [req.file] : [];
  if (Array.isArray(f)) return f;
  return [...(f.file ?? []), ...(f.files ?? [])];
}

/** Preview pictures sent with the upload (field "thumbnails"; each one's file name is the index of its file). */
export function uploadedThumbnails(req: Request): Express.Multer.File[] {
  const f = req.files;
  if (!f || Array.isArray(f)) return [];
  return f.thumbnails ?? [];
}

/** Multer has already written the files to disk; remove them when the request is rejected. */
export function discardUploadedFiles(req: Request) {
  for (const file of [...uploadedFiles(req), ...uploadedThumbnails(req)]) fs.promises.unlink(file.path).catch(() => {});
}
