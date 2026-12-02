import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { env } from '../env.js';

export type SaveOptions = {
  token: string;
  originalName: string;
  /** Position of the file within its share; makes keys unique when a share has several files. */
  index?: number;
  mimeType?: string;
  /** 'thumb' = the file's preview picture (key gets a "_thumb" suffix next to the file's own key). */
  variant?: 'thumb';
};

export type SaveResult = {
  storageKey: string;
  size?: number;
};

export type StatResult = {
  exists: boolean;
  size?: number;
};

export type StorageAdapter = {
  /** Folder where in-flight uploads are written. Must be on the same filesystem as final storage. */
  tmpDir: string;
  saveFromDisk: (tmpPath: string, opts: SaveOptions) => Promise<SaveResult>;
  getStream: (storageKey: string) => Readable;
  stat: (storageKey: string) => Promise<StatResult>;
  delete: (storageKey: string) => Promise<void>;
  /** Remove leftover files in tmpDir older than maxAgeMs. Returns how many were removed. */
  sweepTmp: (maxAgeMs: number) => Promise<number>;
};

/** True for "file does not exist" errors from Node's fs module. */
function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

function safeJoin(baseDir: string, key: string): string {
  const absBase = path.resolve(baseDir);
  const absTarget = path.resolve(absBase, key);
  const rel = path.relative(absBase, absTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Invalid storageKey');
  }
  return absTarget;
}

function sanitizeExt(ext: string): string {
  const lowered = (ext || '').toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(lowered) ? lowered : '';
}

// Keys are dated folders (UTC) + token + safe extension, e.g. 2026/12/01/ab12...cd.pdf
function buildStorageKey(token: string, originalName: string, index?: number, variant?: 'thumb'): string {
  const now = new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const ext = sanitizeExt(path.extname(originalName || ''));
  const suffix = (index === undefined ? '' : `_${index}`) + (variant ? `_${variant}` : '');
  return [yyyy, mm, dd, `${token}${suffix}${ext}`].join('/');
}

function makeLocalAdapter(baseDir: string): StorageAdapter {
  const absBase = path.resolve(baseDir);
  const tmpDir = path.join(absBase, '_tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  return {
    tmpDir,
    async saveFromDisk(tmpPath, opts) {
      const key = buildStorageKey(opts.token, opts.originalName, opts.index, opts.variant);
      const absDest = safeJoin(absBase, key);
      await fsp.mkdir(path.dirname(absDest), { recursive: true });
      await fsp.rename(tmpPath, absDest);
      const st = await fsp.stat(absDest);
      return { storageKey: key, size: st.size };
    },
    getStream(storageKey) {
      return fs.createReadStream(safeJoin(absBase, storageKey));
    },
    async stat(storageKey) {
      try {
        const st = await fsp.stat(safeJoin(absBase, storageKey));
        return { exists: true, size: st.size };
      } catch (err) {
        if (isNotFound(err)) return { exists: false };
        throw err;
      }
    },
    async delete(storageKey) {
      try {
        await fsp.unlink(safeJoin(absBase, storageKey));
      } catch (err) {
        if (isNotFound(err)) return;
        throw err;
      }
    },
    async sweepTmp(maxAgeMs) {
      let removed = 0;
      const cutoff = Date.now() - maxAgeMs;
      for (const name of await fsp.readdir(tmpDir)) {
        const abs = path.join(tmpDir, name);
        try {
          const st = await fsp.stat(abs);
          if (st.isFile() && st.mtimeMs < cutoff) {
            await fsp.unlink(abs);
            removed += 1;
          }
        } catch (err) {
          if (!isNotFound(err)) console.error('tmp sweep error:', abs, err);
        }
      }
      return removed;
    },
  };
}

function makeAdapter(): StorageAdapter {
  if (env.STORAGE_TYPE === 's3') {
    throw new Error('STORAGE_TYPE=s3 is not implemented yet. Use STORAGE_TYPE=local.');
  }
  return makeLocalAdapter(env.STORAGE_LOCAL_DIR);
}

export const storageService: StorageAdapter = makeAdapter();
