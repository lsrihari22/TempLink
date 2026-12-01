import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { env } from '../env.js';
import { storageService } from '../services/storageService.js';

// Uploads land in the storage tmp folder first (same filesystem as final storage, so the
// later rename is atomic). Leftovers are swept by the cleanup job.
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, storageService.tmpDir),
  filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
});

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  const mime = String(file.mimetype || '').toLowerCase();
  const ext = path.extname(file.originalname || '').toLowerCase();

  const mimeAllowed = env.ALLOWED_MIME_SET ? env.ALLOWED_MIME_SET.has(mime) : true;
  const extAllowed = env.ALLOWED_EXT_SET ? env.ALLOWED_EXT_SET.has(ext) : true;

  if (!mimeAllowed || !extAllowed) {
    // Shaped like a MulterError so the global error handler turns it into a 400.
    const err = Object.assign(new Error('Invalid file type'), { name: 'MulterError', code: 'INVALID_FILE_TYPE' });
    return cb(err);
  }
  return cb(null, true);
};

const upload = multer({
  storage,
  limits: { fileSize: env.MAX_FILE_SIZE_BYTES, files: 1, fields: 10 },
  fileFilter,
});

export default upload;
