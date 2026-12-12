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

export const MAX_FILE_NAME_LENGTH = 255;

/**
 * The file name is chosen by the client (and the UI now lets people rename files), so never trust it:
 * keep only the last path segment (no "../" or folders), drop control characters, trim, and cap the
 * length while keeping the extension. Recipients see and save files under this name.
 */
export function sanitizeFileName(name: string): string {
  const lastSegment = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = lastSegment
    .replace(/\s+/g, ' ') // tabs/newlines/runs of spaces → one space (first, so "a<tab>b" stays two words)
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file';
  if (cleaned.length <= MAX_FILE_NAME_LENGTH) return cleaned;
  const ext = path.extname(cleaned).slice(0, 16);
  return cleaned.slice(0, MAX_FILE_NAME_LENGTH - ext.length) + ext;
}

/** Preview pictures may only be these image types (checked again on the real bytes in the upload route). */
export const THUMBNAIL_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  if (file.fieldname === 'thumbnails') {
    // Not a shared file, so the ALLOWED_MIME/EXTS lists don't apply – only small preview pictures do.
    const mime = String(file.mimetype || '').toLowerCase();
    if (!THUMBNAIL_TYPES.has(mime) && mime !== 'application/octet-stream') {
      const err = Object.assign(new Error('Invalid preview image'), { name: 'MulterError', code: 'INVALID_FILE_TYPE' });
      return cb(err);
    }
    return cb(null, true);
  }
  file.originalname = sanitizeFileName(fixFilenameEncoding(file.originalname || ''));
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
  // files: every file part counts, so room for one preview picture per file.
  limits: { fileSize: env.MAX_FILE_SIZE_BYTES, files: env.MAX_FILES * 2, fields: 10 },
  fileFilter,
});

/**
 * Accepts up to MAX_FILES files in the repeatable field "files" (and the legacy single field "file"),
 * plus up to one preview picture per file in "thumbnails".
 */
export const uploadFields = upload.fields([
  { name: 'files', maxCount: env.MAX_FILES },
  { name: 'file', maxCount: 1 },
  { name: 'thumbnails', maxCount: env.MAX_FILES },
]);

export default upload;
