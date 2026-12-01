import { env } from '../env.js';
import { prisma } from '../database/client.js';
import { Prisma, type Share as ShareModel, type ShareFile as ShareFileModel } from '@prisma/client';

// A "share" is one link. It contains one or more files; each file has its own download counter
// and the share's maxDownloads applies to each file separately.

/** True when `err` is a Prisma "known request" error with this code (P2002 unique clash, P2025 not found…). */
function isPrismaError(err: unknown, code: string): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

export type ShareFileRecord = {
  id: string;
  position: number;
  originalName: string;
  mimeType: string;
  size: number;
  storageKey: string;
  downloadCount: number;
};

export type ShareRecord = {
  id: string;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  maxDownloads: number;
  isDeleted: boolean;
  passwordHash: string | null;
  deleteKeyHash: string | null;
  files: ShareFileRecord[];
};

export type FileStatus = 'active' | 'expired' | 'deleted' | 'exhausted';

export type ShareFileDTO = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  downloadCount: number;
  remainingDownloads: number;
};

export type ShareInfoDTO = {
  token: string;
  files: ShareFileDTO[];
  fileCount: number;
  totalSize: number;
  createdAt: Date;
  expiresAt: Date;
  maxDownloads: number;
  passwordProtected: boolean;
  status: FileStatus;
};

/** Can this file still be downloaded (as far as the counter goes)? */
export function fileAvailable(share: Pick<ShareRecord, 'maxDownloads'>, file: Pick<ShareFileRecord, 'downloadCount'>) {
  return file.downloadCount < share.maxDownloads;
}

export function statusOf(s: Pick<ShareRecord, 'isDeleted' | 'expiresAt' | 'maxDownloads' | 'files'>): FileStatus {
  if (s.isDeleted) return 'deleted';
  if (s.expiresAt.getTime() <= Date.now()) return 'expired';
  if (!s.files.some((f) => fileAvailable(s, f))) return 'exhausted'; // every file used up
  return 'active';
}

function mapFile(row: ShareFileModel): ShareFileRecord {
  return {
    id: row.id,
    position: row.position,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: Number(row.fileSize),
    storageKey: row.storagePath,
    downloadCount: row.downloadCount,
  };
}

function mapShare(row: ShareModel & { files: ShareFileModel[] }): ShareRecord {
  return {
    id: row.id,
    token: row.token,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    maxDownloads: row.maxDownloads,
    isDeleted: row.isDeleted,
    passwordHash: row.passwordHash,
    deleteKeyHash: row.deleteKeyHash,
    files: row.files.map(mapFile).sort((a, b) => a.position - b.position),
  };
}

export function toInfo(s: ShareRecord): ShareInfoDTO {
  return {
    token: s.token,
    files: s.files.map((f) => ({
      id: f.id,
      originalName: f.originalName,
      mimeType: f.mimeType,
      size: f.size,
      downloadCount: f.downloadCount,
      remainingDownloads: Math.max(s.maxDownloads - f.downloadCount, 0),
    })),
    fileCount: s.files.length,
    totalSize: s.files.reduce((sum, f) => sum + f.size, 0),
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    maxDownloads: s.maxDownloads,
    passwordProtected: s.passwordHash !== null,
    status: statusOf(s),
  };
}

export type NewShareFile = { originalName: string; mimeType: string; size: number; storageKey: string };

export async function create(input: {
  token: string;
  files: NewShareFile[];
  expiresAt?: Date;
  maxDownloads?: number;
  passwordHash?: string | null;
  deleteKeyHash?: string | null;
}): Promise<ShareRecord> {
  const expiresAt = input.expiresAt ?? new Date(Date.now() + env.DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000);
  try {
    // Share + all its files in one statement (Prisma "nested create" runs in a transaction).
    const row = await prisma.share.create({
      data: {
        token: input.token,
        expiresAt,
        maxDownloads: input.maxDownloads ?? env.DEFAULT_MAX_DOWNLOADS,
        passwordHash: input.passwordHash ?? null,
        deleteKeyHash: input.deleteKeyHash ?? null,
        files: {
          create: input.files.map((f, position) => ({
            position,
            originalName: f.originalName,
            fileSize: BigInt(f.size),
            mimeType: f.mimeType,
            storagePath: f.storageKey,
          })),
        },
      },
      include: { files: true },
    });
    return mapShare(row);
  } catch (err) {
    if (isPrismaError(err, 'P2002')) throw new Error('TOKEN_CONFLICT');
    throw err;
  }
}

export async function get(token: string): Promise<ShareRecord | null> {
  const row = await prisma.share.findUnique({ where: { token }, include: { files: true } });
  return row ? mapShare(row) : null;
}

/** Remember that a download is starting (the cleanup job won't delete files mid-stream). */
async function touchLastDownload(token: string) {
  await prisma.$executeRaw`
    UPDATE "shares" SET "lastDownloadAt" = (NOW() AT TIME ZONE 'UTC') WHERE "token" = ${token}
  `;
}

/**
 * Atomically claims one download of each listed file that still has downloads left (and whose share
 * is live). A single conditional UPDATE, so concurrent requests can never push a counter past the
 * limit. Returns the ids actually claimed (possibly fewer than asked for).
 */
export async function consumeFiles(token: string, fileIds: string[]): Promise<string[]> {
  if (fileIds.length === 0) return [];
  await touchLastDownload(token); // before claiming: closes a tiny race with the cleanup job
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "share_files" AS sf
    SET "downloadCount" = sf."downloadCount" + 1
    FROM "shares" AS s
    WHERE sf."shareId" = s."id"
      AND s."token" = ${token}
      AND sf."id" = ANY(${fileIds})
      AND NOT s."isDeleted"
      AND s."expiresAt" > (NOW() AT TIME ZONE 'UTC')
      AND sf."downloadCount" < s."maxDownloads"
    RETURNING sf."id"
  `;
  return rows.map((r) => r.id);
}

/** Give back downloads that failed because of a server-side error (not a client abort). */
export async function releaseFiles(fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return;
  await prisma.$executeRaw`
    UPDATE "share_files" SET "downloadCount" = GREATEST("downloadCount" - 1, 0) WHERE "id" = ANY(${fileIds})
  `;
}

export async function markDeleted(token: string): Promise<void> {
  try {
    await prisma.share.update({ where: { token }, data: { isDeleted: true, deletedAt: new Date() } });
  } catch (err) {
    if (isPrismaError(err, 'P2025')) return;
    throw err;
  }
}
