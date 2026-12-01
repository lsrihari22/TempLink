import express from 'express';
import type { Request, Response } from 'express';
import { getMany, statusOf } from '../services/fileService.js';
import { TOKEN_REGEX } from '../utils/token.js';
import { sendError } from '../utils/http.js';

const router = express.Router();

export const MAX_STATUS_TOKENS = 50;

// POST /api/status  { tokens: string[] }
// Live status of several shares in ONE request (the "My links" list polls this), so polling many
// links doesn't burn through the rate limit. Returns counts only – no file names – so it reveals no
// more than the share's own /info does to anyone holding the link.
router.post('/status', async (req: Request, res: Response) => {
  const tokens = (req.body as { tokens?: unknown } | undefined)?.tokens;
  if (
    !Array.isArray(tokens) ||
    tokens.length > MAX_STATUS_TOKENS ||
    !tokens.every((t) => typeof t === 'string' && TOKEN_REGEX.test(t))
  ) {
    return sendError(res, 400, 'BAD_REQUEST', `tokens must be an array of up to ${MAX_STATUS_TOKENS} valid tokens`);
  }

  const unique = [...new Set(tokens as string[])];
  const found = new Map((await getMany(unique)).map((s) => [s.token, s]));

  const shares = unique.map((token) => {
    const s = found.get(token);
    if (!s) return { token, status: 'missing' as const, expiresAt: null, maxDownloads: null, downloads: {} };
    return {
      token,
      status: statusOf(s),
      expiresAt: s.expiresAt,
      maxDownloads: s.maxDownloads,
      downloads: Object.fromEntries(s.files.map((f) => [f.id, f.downloadCount])),
    };
  });
  return res.status(200).json({ data: { shares } });
});

export default router;
