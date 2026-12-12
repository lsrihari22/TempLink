import type { NextFunction, Request, Response } from 'express';
import { env } from '../env.js';
import { TOKEN_REGEX } from '../utils/token.js';
import { discardUploadedFiles } from './uploadedFiles.js';

export type ValidatedUpload = {
  expiresAt?: Date;
  maxDownloads?: number;
  password?: string;
  senderName?: string;
  /** Per-file notes, in the same order as the uploaded files (null = no note for that file). */
  descriptions?: (string | null)[];
  /** One download destroys the whole link (forces maxDownloads = 1). */
  burnAfterReading?: boolean;
  encrypted?: boolean;
  encryptedManifest?: string;
};

export const MAX_DESCRIPTION_LENGTH = 300;
export const MAX_ENCRYPTED_MANIFEST_LENGTH = 65536;
const ENCRYPTED_MANIFEST_REGEX = new RegExp(`^[A-Za-z0-9_-]{38,${MAX_ENCRYPTED_MANIFEST_LENGTH}}$`);

function parseFlag(raw: unknown): boolean | null | undefined {
  if (raw === undefined || raw === '') return undefined;
  const value = String(raw).trim().toLowerCase();
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return null;
}

/**
 * Multi-line text typed by a person: line breaks are kept (normalised to \n, at most one empty line in
 * a row), other control characters removed, spaces within a line collapsed, trimmed.
 */
export function cleanMultilineText(value: string): string {
  return (
    value
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex -- removing control characters (except \n) is the point
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

export const MAX_SENDER_NAME_LENGTH = 60;

/** Free text typed by a person: one-line, no control characters, trimmed. */
export function cleanText(value: string): string {
  return (
    value
      .replace(/\s+/g, ' ')
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u001f\u007f]+/g, '')
      .trim()
  );
}

function badRequest(res: Response, message: string) {
  return res.status(400).json({ error: { code: 'BAD_REQUEST', message } });
}

export function validateTokenParam(req: Request, res: Response, next: NextFunction) {
  const token = String(req.params?.token || '');
  if (!TOKEN_REGEX.test(token)) {
    return badRequest(res, 'Invalid token');
  }
  next();
}

type Parsed = { ok: true; value: ValidatedUpload } | { ok: false; message: string };

/** Pure parser (easy to unit test). `body` is the multipart text fields. */
export function parseUploadOptions(body: Record<string, unknown>, now = Date.now()): Parsed {
  const out: ValidatedUpload = {};

  const expiresAtRaw = body.expiresAt;
  if (typeof expiresAtRaw === 'string' && expiresAtRaw.trim()) {
    const parsed = new Date(expiresAtRaw);
    if (Number.isNaN(parsed.getTime())) return { ok: false, message: 'Invalid expiresAt' };
    if (parsed.getTime() <= now) return { ok: false, message: 'expiresAt must be in the future' };
    const maxMs = env.MAX_EXPIRY_HOURS * 60 * 60 * 1000;
    if (parsed.getTime() > now + maxMs) {
      return { ok: false, message: `expiresAt cannot be more than ${env.MAX_EXPIRY_HOURS} hours from now` };
    }
    out.expiresAt = parsed;
  }

  // Relative expiry ("in 24 hours"), computed with the *server's* clock. The UI's presets use this, so a
  // client whose clock runs ahead can't overshoot the maximum the way an absolute date could.
  const inHoursRaw = body.expiresInHours;
  if (inHoursRaw !== undefined && inHoursRaw !== '') {
    if (out.expiresAt) return { ok: false, message: 'Send either expiresAt or expiresInHours, not both' };
    const h = Number(String(inHoursRaw).trim());
    if (!Number.isInteger(h) || h < 1) return { ok: false, message: 'expiresInHours must be a whole number of at least 1' };
    if (h > env.MAX_EXPIRY_HOURS) {
      return { ok: false, message: `expiresInHours cannot exceed ${env.MAX_EXPIRY_HOURS}` };
    }
    out.expiresAt = new Date(now + h * 3_600_000);
  }

  const maxRaw = body.maxDownloads;
  if (maxRaw !== undefined && maxRaw !== '') {
    const n = typeof maxRaw === 'number' ? Math.trunc(maxRaw) : Number(String(maxRaw).trim());
    if (!Number.isInteger(n)) return { ok: false, message: 'maxDownloads must be a positive integer' };
    if (n < 1) return { ok: false, message: 'maxDownloads must be at least 1' };
    if (n > env.MAX_DOWNLOADS_CAP) {
      return { ok: false, message: `maxDownloads cannot exceed ${env.MAX_DOWNLOADS_CAP}` };
    }
    out.maxDownloads = n;
  }

  const pw = body.password;
  if (typeof pw === 'string' && pw.length > 0) {
    if (pw.length < env.PASSWORD_MIN_LENGTH) {
      return { ok: false, message: `password must be at least ${env.PASSWORD_MIN_LENGTH} characters` };
    }
    if (pw.length > env.PASSWORD_MAX_LENGTH) {
      return { ok: false, message: `password must be at most ${env.PASSWORD_MAX_LENGTH} characters` };
    }
    out.password = pw;
  }

  // Optional "who is sharing this", shown to recipients. Blank = anonymous ("Someone shared…").
  const senderRaw = body.senderName;
  if (typeof senderRaw === 'string') {
    const name = cleanText(senderRaw);
    if (name.length > MAX_SENDER_NAME_LENGTH) {
      return { ok: false, message: `senderName must be at most ${MAX_SENDER_NAME_LENGTH} characters` };
    }
    if (name) out.senderName = name;
  }

  // Optional per-file descriptions: a JSON array of strings (or null) in the same order as the files,
  // e.g. ["Front side", null, "Signed copy"]. Sent as one multipart text field.
  const descRaw = body.fileDescriptions;
  if (typeof descRaw === 'string' && descRaw.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(descRaw);
    } catch {
      return { ok: false, message: 'fileDescriptions must be a JSON array of strings' };
    }
    if (!Array.isArray(parsed) || !parsed.every((d) => d === null || typeof d === 'string')) {
      return { ok: false, message: 'fileDescriptions must be a JSON array of strings' };
    }
    const descriptions = (parsed as (string | null)[]).map((d) => (d ? cleanMultilineText(d) || null : null));
    if (descriptions.some((d) => d !== null && d.length > MAX_DESCRIPTION_LENGTH)) {
      return { ok: false, message: `Each file description must be at most ${MAX_DESCRIPTION_LENGTH} characters` };
    }
    if (descriptions.some((d) => d !== null)) out.descriptions = descriptions;
  }

  // "Burn after reading": exactly one download, then the whole link is destroyed.
  const burnRaw = body.burnAfterReading;
  if (burnRaw !== undefined && burnRaw !== '') {
    const value = String(burnRaw).trim().toLowerCase();
    if (!['true', 'false', '1', '0'].includes(value)) {
      return { ok: false, message: 'burnAfterReading must be true or false' };
    }
    if (value === 'true' || value === '1') {
      if (out.maxDownloads !== undefined && out.maxDownloads !== 1) {
        return { ok: false, message: 'Burn after reading allows exactly one download (maxDownloads must be 1)' };
      }
      out.burnAfterReading = true;
      out.maxDownloads = 1;
    }
  }

  const encrypted = parseFlag(body.encrypted);
  if (encrypted === null) return { ok: false, message: 'encrypted must be true or false' };
  const manifestRaw = body.encryptedManifest;
  const hasManifest = typeof manifestRaw === 'string' && manifestRaw !== '';
  if (encrypted) {
    if (!hasManifest || !ENCRYPTED_MANIFEST_REGEX.test(manifestRaw)) {
      return { ok: false, message: 'encryptedManifest is missing or invalid' };
    }
    if (out.senderName || body.fileDescriptions) {
      return { ok: false, message: 'Encrypted uploads keep the sender name and descriptions inside encryptedManifest' };
    }
    out.encrypted = true;
    out.encryptedManifest = manifestRaw;
  } else if (hasManifest) {
    return { ok: false, message: 'encryptedManifest is only allowed with encrypted=true' };
  }

  return { ok: true, value: out };
}

export function validateUploadOptions(req: Request, res: Response, next: NextFunction) {
  const parsed = parseUploadOptions((req.body ?? {}) as Record<string, unknown>);
  if (!parsed.ok) {
    discardUploadedFiles(req); // multer already wrote them to disk
    return badRequest(res, parsed.message);
  }
  res.locals.validatedUpload = parsed.value;
  next();
}
