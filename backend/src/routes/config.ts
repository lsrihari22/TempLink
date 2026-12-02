import express from 'express';
import { env } from '../env.js';

const router = express.Router();

// Public limits so the frontend never has to hardcode them.
router.get('/config', (_req, res) => {
  res.status(200).json({
    data: {
      maxFileSizeBytes: env.MAX_FILE_SIZE_BYTES,
      maxFiles: env.MAX_FILES,
      maxTotalSizeBytes: env.MAX_TOTAL_SIZE_BYTES,
      defaultExpiryHours: env.DEFAULT_EXPIRY_HOURS,
      maxExpiryHours: env.MAX_EXPIRY_HOURS,
      defaultMaxDownloads: env.DEFAULT_MAX_DOWNLOADS,
      maxDownloadsCap: env.MAX_DOWNLOADS_CAP,
      passwordMinLength: env.PASSWORD_MIN_LENGTH,
      passwordMaxLength: env.PASSWORD_MAX_LENGTH,
    },
  });
});

export default router;
