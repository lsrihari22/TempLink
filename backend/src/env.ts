import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Single source of truth for configuration. Every other module reads from `env`
// instead of touching process.env directly.

const here = path.dirname(fileURLToPath(import.meta.url));
// backend/src (dev) and backend/dist (prod) both sit one level below the backend root.
export const BACKEND_ROOT = path.resolve(here, '..');

// Load backend/.env if present (Node >= 20.12). Real environment variables win.
try {
  process.loadEnvFile(path.join(BACKEND_ROOT, '.env'));
} catch {
  /* no .env file - fine */
}

function toInt(value: string | undefined, def: number, min = 1): number {
  if (!value) return def;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= min ? n : def;
}

function toBool(value: string | undefined, def: boolean): boolean {
  if (value === undefined || value === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function toListSet(value: string | undefined): Set<string> | null {
  if (!value) return null;
  const items = value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return items.length ? new Set(items) : null;
}

const NODE_ENV = process.env.NODE_ENV ?? 'development';
const IS_PROD = NODE_ENV === 'production';

const MAX_DOWNLOADS_CAP = toInt(process.env.MAX_DOWNLOADS_CAP, 10);
const MAX_EXPIRY_HOURS = toInt(process.env.MAX_EXPIRY_HOURS, 24 * 7);

function resolveSigningSecret(): string {
  const configured = process.env.DOWNLOAD_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 32) return configured;
  if (IS_PROD) {
    throw new Error('DOWNLOAD_SIGNING_SECRET must be set (at least 32 characters) in production');
  }
  console.warn(
    '[env] DOWNLOAD_SIGNING_SECRET not set (or shorter than 32 chars); using a random per-process secret. ' +
      'Password-unlock tickets will be invalidated on every restart.',
  );
  return crypto.randomBytes(32).toString('hex');
}

function resolveAdminToken(): string | null {
  const raw = process.env.ADMIN_TOKEN?.trim();
  if (!raw) return null;
  if (raw.length < 32) {
    console.warn('ADMIN_TOKEN is shorter than 32 characters: the admin page stays turned off');
    return null;
  }
  return raw;
}

const storageDirRaw = process.env.STORAGE_LOCAL_DIR?.trim();

export const env = {
  NODE_ENV,
  IS_PROD,
  PORT: toInt(process.env.PORT, 3000),
  TRUST_PROXY: toInt(process.env.TRUST_PROXY, 1, 0),
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null,
  CORS_ORIGINS: toListSet(process.env.CORS_ORIGINS),

  // Upload limits
  MAX_FILE_SIZE_BYTES: toInt(process.env.MAX_FILE_SIZE_MB, 50) * 1024 * 1024, // per file
  MAX_FILES: toInt(process.env.MAX_FILES, 10), // files per share
  MAX_TOTAL_SIZE_BYTES: toInt(process.env.MAX_TOTAL_SIZE_MB, 100) * 1024 * 1024, // all files of one upload together
  // Everything stored on the server together (all live shares). 0 = no limit. Protects the disk from
  // being filled up by many uploads, each within its own limits.
  MAX_STORAGE_BYTES: toInt(process.env.MAX_STORAGE_MB, 5120, 0) * 1024 * 1024,
  ALLOWED_MIME_SET: toListSet(process.env.ALLOWED_MIME),
  ALLOWED_EXT_SET: toListSet(process.env.ALLOWED_EXTS),

  // Expiry / download policy
  DEFAULT_EXPIRY_HOURS: Math.min(toInt(process.env.DEFAULT_EXPIRY_HOURS, 24), MAX_EXPIRY_HOURS),
  MAX_EXPIRY_HOURS,
  DEFAULT_MAX_DOWNLOADS: Math.min(toInt(process.env.DEFAULT_MAX_DOWNLOADS, 1), MAX_DOWNLOADS_CAP),
  MAX_DOWNLOADS_CAP,

  // Password protection
  PASSWORD_MIN_LENGTH: toInt(process.env.PASSWORD_MIN_LENGTH, 6),
  PASSWORD_MAX_LENGTH: 128,
  TICKET_TTL_SECONDS: toInt(process.env.TICKET_TTL_SECONDS, 300),
  SIGNING_SECRET: resolveSigningSecret(),

  // Storage
  STORAGE_TYPE: (process.env.STORAGE_TYPE?.trim().toLowerCase() === 's3' ? 's3' : 'local') as
    | 'local'
    | 's3',
  // Relative paths resolve against the backend package root. Default: <repo>/uploads
  STORAGE_LOCAL_DIR: path.resolve(BACKEND_ROOT, storageDirRaw || '../uploads'),

  // Rate limits: max requests per client per 15-minute window
  RATE_LIMIT_API: toInt(process.env.RATE_LIMIT_API, 100),
  RATE_LIMIT_STATUS: toInt(process.env.RATE_LIMIT_STATUS, 600),
  RATE_LIMIT_UPLOAD: toInt(process.env.RATE_LIMIT_UPLOAD, 10),
  RATE_LIMIT_DOWNLOAD: toInt(process.env.RATE_LIMIT_DOWNLOAD, 60),
  // Password attempts per client *per file*
  RATE_LIMIT_UNLOCK: toInt(process.env.RATE_LIMIT_UNLOCK, 10),
  RATE_LIMIT_REPORT: toInt(process.env.RATE_LIMIT_REPORT, 5),

  ADMIN_TOKEN: resolveAdminToken(),

  // Log every SQL query (noisy). Default: on in development, off in production.
  DB_LOG_QUERIES: toBool(process.env.DB_LOG_QUERIES, !IS_PROD),

  // Cleanup job
  CLEANUP_ENABLED: toBool(process.env.CLEANUP_ENABLED, true),
  CLEANUP_INTERVAL_MS: toInt(process.env.CLEANUP_INTERVAL_MS, 5 * 60 * 1000),
  CLEANUP_BATCH_SIZE: toInt(process.env.CLEANUP_BATCH_SIZE, 200),
  // true  = keep rows (marked deleted) forever; false = purge rows after the window below
  CLEANUP_SOFT_DELETE_ONLY: toBool(process.env.CLEANUP_SOFT_DELETE_ONLY, false),
  CLEANUP_PURGE_AFTER_HOURS: toInt(process.env.CLEANUP_PURGE_AFTER_HOURS, 24),
  REPORT_RETENTION_DAYS: toInt(process.env.REPORT_RETENTION_DAYS, 90),
  // Do not delete a blob until this long after its last download started (protects in-flight streams)
  CLEANUP_DOWNLOAD_GRACE_MINUTES: toInt(process.env.CLEANUP_DOWNLOAD_GRACE_MINUTES, 15),
  // Half-finished uploads in the tmp folder older than this are removed
  CLEANUP_TMP_MAX_AGE_HOURS: toInt(process.env.CLEANUP_TMP_MAX_AGE_HOURS, 1),
};
