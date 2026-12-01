import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { env } from '../env.js';
import { storageService } from '../services/storageService.js';
import { isAllowedType } from './fileType.js';

// Uploads land in the storage tmp folder first (same filesystem as final storage, so the
// later rename is atomic). Leftovers are swept by the cleanup job.
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, storageService.tmpDir),
  filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
});

/**
 * multer 2.x lets busboy decode multipart filenames as latin1, but browsers send UTF-8, so
 * "résumé.txt" arrives as "rÃ©sumÃ©.txt". Re-decode as UTF-8; keep the original if the bytes
 * aren't valid UTF-8 (a client that really did send latin1). Pure ASCII names are unchanged.
 */
export function fixFilenameEncoding(name: string): string {
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  return utf8.includes('�') ? name : utf8;
}

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  file.originalname = fixFilenameEncoding(file.originalname || '');
  // Early check on the *claimed* type; resolveFileType re-checks the real bytes after saving.
  if (!isAllowedType(String(file.mimetype || ''), path.extname(file.originalname || ''))) {
    // Shaped like a MulterError so the global error handler turns it into a 400.
    const err = Object.assign(new Error('Invalid file type'), { name: 'MulterError', code: 'INVALID_FILE_TYPE' });
    return cb(err);
  }
  return cb(null, true);
};

const upload = multer({
  storage,
  limits: { fileSize: env.MAX_FILE_SIZE_BYTES, files: env.MAX_FILES, fields: 10 },
  fileFilter,
});

/** Accepts up to MAX_FILES files in the repeatable field "files" (and the legacy single field "file"). */
export const uploadFields = upload.fields([
  { name: 'files', maxCount: env.MAX_FILES },
  { name: 'file', maxCount: 1 },
]);

export default upload;
