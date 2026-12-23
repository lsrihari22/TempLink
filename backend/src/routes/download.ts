import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { ZipArchive } from 'archiver';
import {
  blobKeys,
  consumeFiles,
  fileAvailable,
  get,
  markDeleted,
  releaseFiles,
  statusOf,
  type ShareFileRecord,
  type ShareRecord,
} from '../services/fileService.js';
import { storageService } from '../services/storageService.js';
import { validateTokenParam } from '../middleware/validation.js';
import { refuseLinkPreviews } from '../middleware/linkPreview.js';
import { verifyTicket } from '../utils/ticket.js';
import { sendError, sendGone } from '../utils/http.js';

const router = express.Router();

function contentDisposition(originalName: string): string {
  const base = path.basename(originalName).replace(/[\r\n\t\0]+/g, '') || 'download';
  const ascii = base.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(base).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Safe, unique names inside the zip: no folders/".." (zip-slip), duplicates become "a (2).txt". */
export function zipEntryNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((raw) => {
    const clean = raw.replace(/[\\/]/g, '_').replace(/[\r\n\t\0]+/g, '').replace(/^\.+/, '') || 'file';
    const ext = path.extname(clean);
    const stem = clean.slice(0, clean.length - ext.length);
    let candidate = clean;
    for (let i = 2; seen.has(candidate.toLowerCase()); i++) candidate = `${stem} (${i})${ext}`;
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Loads the share and checks it may be downloaded (exists, active, password ticket). Sends the error itself. */
async function loadShare(req: Request, res: Response): Promise<ShareRecord | null> {
  const token = String(req.params.token);
  const share = await get(token);
  if (!share) {
    sendError(res, 404, 'NOT_FOUND', 'File not found');
    return null;
  }
  const status = statusOf(share);
  if (status !== 'active') {
    sendGone(res, status);
    return null;
  }
  if (share.passwordHash && !verifyTicket(req.query.ticket, token)) {
    sendError(res, 401, 'PASSWORD_REQUIRED', 'This file is password protected');
    return null;
  }
  return share;
}

/**
 * After a successful download: delete blobs whose limit is now reached; retire the share if all are.
 * Burn after reading: delete EVERY blob and retire the share at once – nothing is left on the server.
 */
async function afterDownload(token: string) {
  const share = await get(token);
  if (!share) return;
  for (const f of share.files) {
    if (share.burnAfterReading || !fileAvailable(share, f)) {
      for (const key of blobKeys(f)) {
        await storageService.delete(key).catch((e) => console.error('blob delete failed:', e));
      }
    }
  }
  const status = statusOf(share);
  if (status === 'exhausted' || status === 'burned') await markDeleted(token);
}

/** Answer for "nothing could be claimed": figure out the freshest reason. */
async function sendLostRace(res: Response, token: string) {
  const fresh = await get(token);
  const s = fresh ? statusOf(fresh) : 'deleted';
  return sendGone(res, s === 'active' ? 'exhausted' : s);
}

const zipName = (share: ShareRecord) => `templink-${share.token.slice(0, 8)}.zip`;

async function sendSingleHead(res: Response, file: ShareFileRecord) {
  const st = await storageService.stat(file.storageKey);
  if (!st.exists) return sendError(res, 410, 'DELETED', 'File is no longer available');
  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Length', String(st.size ?? file.size));
  res.setHeader('Content-Disposition', contentDisposition(file.originalName));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).end();
}

function sendZipHead(res: Response, share: ShareRecord) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', contentDisposition(zipName(share)));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).end();
}

async function sendSingle(res: Response, share: ShareRecord, file: ShareFileRecord) {
  // Check the blob exists *before* spending a download.
  const st = await storageService.stat(file.storageKey);
  if (!st.exists) {
    if (share.files.length === 1) await markDeleted(share.token).catch(() => {});
    return sendError(res, 410, 'DELETED', 'File is no longer available');
  }

  const claimed = await consumeFiles(share.token, [file.id]);
  if (claimed.length === 0) return sendLostRace(res, share.token); // last download taken, or it just expired

  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Length', String(st.size ?? file.size));
  res.setHeader('Content-Disposition', contentDisposition(file.originalName));
  res.setHeader('Cache-Control', 'no-store');

  const stream = storageService.getStream(file.storageKey);
  let failed = false;
  stream.on('error', (err) => {
    console.error('Stream error:', err);
    // Server-side failure: give the download back. (A client that simply disconnects keeps it spent.)
    if (!failed) {
      failed = true;
      releaseFiles(claimed).catch((e) => console.error('releaseFiles failed:', e));
    }
    if (!res.headersSent) {
      res.removeHeader('Content-Type');
      res.removeHeader('Content-Length');
      res.removeHeader('Content-Disposition');
      sendError(res, 500, 'INTERNAL', 'Could not read file');
    } else {
      res.destroy();
    }
  });
  // 'close', not 'finish': 'finish' never fires if the client hangs up first (even right after receiving
  // the last byte), which left used-up/burned files on disk until the cleanup job. The download is spent
  // either way (only a server-side read error gives it back), so tidy up on every close.
  res.once('close', () => {
    if (!failed) afterDownload(share.token).catch((e) => console.error('afterDownload failed:', e));
  });
  stream.pipe(res);
}

async function sendZip(res: Response, share: ShareRecord) {
  // "Download all" = every file that still has downloads left and whose blob is present.
  const candidates: ShareFileRecord[] = [];
  for (const f of share.files) {
    if (fileAvailable(share, f) && (await storageService.stat(f.storageKey)).exists) candidates.push(f);
  }
  const claimedIds = await consumeFiles(
    share.token,
    candidates.map((f) => f.id),
  );
  const claimed = candidates.filter((f) => claimedIds.includes(f.id));
  if (claimed.length === 0) return sendLostRace(res, share.token);

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', contentDisposition(zipName(share)));
  res.setHeader('Cache-Control', 'no-store');

  // Streams each file into the zip and the zip straight to the client: memory stays small.
  const archive = new ZipArchive({ zlib: { level: share.encryptedManifest ? 0 : 6 } });
  let failed = false;
  archive.on('error', (err) => {
    console.error('Zip error:', err);
    if (!failed) {
      failed = true;
      releaseFiles(claimedIds).catch((e) => console.error('releaseFiles failed:', e));
    }
    if (!res.headersSent) sendError(res, 500, 'INTERNAL', 'Could not build the zip');
    else res.destroy();
  });
  // 'close', not 'finish': 'finish' never fires if the client hangs up first (even right after receiving
  // the last byte), which left used-up/burned files on disk until the cleanup job. The download is spent
  // either way (only a server-side read error gives it back), so tidy up on every close.
  res.once('close', () => {
    if (!failed) afterDownload(share.token).catch((e) => console.error('afterDownload failed:', e));
  });

  archive.pipe(res);
  const names = zipEntryNames(claimed.map((f) => f.originalName));
  claimed.forEach((f, i) => archive.append(storageService.getStream(f.storageKey), { name: names[i] }));
  await archive.finalize().catch(() => {}); // errors are handled by the 'error' listener above
}

// GET /api/file/:token/download[?ticket]  →  the file (single-file share) or a zip of all available files
router.get('/file/:token/download', refuseLinkPreviews, validateTokenParam, async (req: Request, res: Response) => {
  const share = await loadShare(req, res);
  if (!share) return;
  if (req.method === 'HEAD') return share.files.length === 1 ? sendSingleHead(res, share.files[0]) : sendZipHead(res, share);
  if (share.files.length === 1) return sendSingle(res, share, share.files[0]);
  return sendZip(res, share);
});

// GET /api/file/:token/files/:fileId/download[?ticket]  →  one file of the share
router.get('/file/:token/files/:fileId/download', refuseLinkPreviews, validateTokenParam, async (req: Request, res: Response) => {
  const share = await loadShare(req, res);
  if (!share) return;
  const file = share.files.find((f) => f.id === String(req.params.fileId));
  if (!file) return sendError(res, 404, 'NOT_FOUND', 'File not found in this share');
  // One download burns the whole link, so picking a single file would destroy the others unseen.
  if (share.burnAfterReading && share.files.length > 1) {
    return sendError(res, 400, 'BAD_REQUEST', 'This link can be downloaded only once, as a whole: use "Download all"');
  }
  if (!fileAvailable(share, file)) return sendGone(res, 'exhausted');
  if (req.method === 'HEAD') return sendSingleHead(res, file);
  return sendSingle(res, share, file);
});

export default router;
