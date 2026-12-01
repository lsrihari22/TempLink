import { env } from '../env.js';
import { prisma } from '../database/client.js';
import { Prisma, type File as FileModel } from '@prisma/client';

/** True when `err` is a Prisma "known request" error with this code (P2002 unique clash, P2025 not found…). */
function isPrismaError(err: unknown, code: string): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

export type FileRecord = {
  token: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: Date;
  expiresAt: Date;
  maxDownloads: number;
  downloadCount: number;
  isDeleted: boolean;
  passwordHash: string | null;
  deleteKeyHash: string | null;
};

export type FileStatus = 'active' | 'expired' | 'deleted' | 'exhausted';

export type FileInfoDTO = {
  token: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: Date;
  expiresAt: Date;
  downloadCount: number;
  maxDownloads: number;
  remainingDownloads: number;
  passwordProtected: boolean;
  status: FileStatus;
};

export function statusOf(r: Pick<FileRecord, 'isDeleted' | 'expiresAt' | 'downloadCount' | 'maxDownloads'>): FileStatus {
  if (r.isDeleted) return 'deleted';
  if (r.expiresAt.getTime() <= Date.now()) return 'expired';
  if (r.downloadCount >= r.maxDownloads) return 'exhausted';
  return 'active';
}

function mapDbToRecord(row: FileModel): FileRecord {
  return {
    token: row.token,
    storageKey: row.storagePath,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: Number(row.fileSize),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    maxDownloads: row.maxDownloads,
    downloadCount: row.downloadCount,
    isDeleted: row.isDeleted,
    passwordHash: row.passwordHash,
    deleteKeyHash: row.deleteKeyHash,
  };
}

export function toInfo(r: FileRecord): FileInfoDTO {
  return {
    token: r.token,
    originalName: r.originalName,
    mimeType: r.mimeType,
    size: r.size,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    downloadCount: r.downloadCount,
    maxDownloads: r.maxDownloads,
    remainingDownloads: Math.max(r.maxDownloads - r.downloadCount, 0),
    passwordProtected: r.passwordHash !== null,
    status: statusOf(r),
  };
}

export async function create(input: {
  token: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  size: number;
  expiresAt?: Date;
  maxDownloads?: number;
  passwordHash?: string | null;
  deleteKeyHash?: string | null;
}): Promise<FileRecord> {
  const expiresAt = input.expiresAt ?? new Date(Date.now() + env.DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000);
  try {
    const row = await prisma.file.create({
      data: {
        token: input.token,
        originalName: input.originalName,
        fileSize: BigInt(input.size),
        mimeType: input.mimeType,
        storagePath: input.storageKey,
        expiresAt,
        maxDownloads: input.maxDownloads ?? env.DEFAULT_MAX_DOWNLOADS,
        passwordHash: input.passwordHash ?? null,
        deleteKeyHash: input.deleteKeyHash ?? null,
      },
    });
    return mapDbToRecord(row);
  } catch (err) {
    if (isPrismaError(err, 'P2002')) throw new Error('TOKEN_CONFLICT');
    throw err;
  }
}

export async function get(token: string): Promise<FileRecord | null> {
  const row = await prisma.file.findUnique({ where: { token } });
  return row ? mapDbToRecord(row) : null;
}

/**
 * Atomically claims one download. The conditional UPDATE means two concurrent requests
 * can never push downloadCount past maxDownloads.
 */
export async function consumeDownload(token: string): Promise<{ record: FileRecord; shouldDelete: boolean } | null> {
  const rows = await prisma.$queryRaw<FileModel[]>`
    UPDATE "files"
    SET "downloadCount" = "downloadCount" + 1,
        "lastDownloadAt" = (NOW() AT TIME ZONE 'UTC')
    WHERE "token" = ${token}
      AND NOT "isDeleted"
      AND "expiresAt" > (NOW() AT TIME ZONE 'UTC')
      AND "downloadCount" < "maxDownloads"
    RETURNING *
  `;
  if (!rows || rows.length === 0) return null;
  const record = mapDbToRecord(rows[0]);
  return { record, shouldDelete: record.downloadCount >= record.maxDownloads };
}

/** Give back a download that failed because of a server-side error (not a client abort). */
export async function releaseDownload(token: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "files"
    SET "downloadCount" = GREATEST("downloadCount" - 1, 0)
    WHERE "token" = ${token} AND NOT "isDeleted"
  `;
}

export async function markDeleted(token: string): Promise<void> {
  try {
    await prisma.file.update({ where: { token }, data: { isDeleted: true, deletedAt: new Date() } });
  } catch (err) {
    if (isPrismaError(err, 'P2025')) return;
    throw err;
  }
}
