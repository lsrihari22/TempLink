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
  description: string | null;
  /** Storage key of the preview picture, if the uploader's browser made one. */
  thumbnailKey: string | null;
};

export type ShareRecord = {
  id: string;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  maxDownloads: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  passwordHash: string | null;
  deleteKeyHash: string | null;
  senderName: string | null;
  burnAfterReading: boolean;
  encryptedManifest: string | null;
  removedAt: Date | null;
  files: ShareFileRecord[];
};

/** 'burned' = a burn-after-reading share whose one download has happened. */
export type FileStatus = 'active' | 'expired' | 'deleted' | 'exhausted' | 'burned' | 'removed';

export type ShareFileDTO = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  description: string | null;
  /** A preview picture can be fetched (GET /api/file/:token/thumbnails/:fileId). */
  hasPreview: boolean;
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
  senderName: string | null;
  burnAfterReading: boolean;
  encrypted: boolean;
  encryptedManifest: string | null;
  status: FileStatus;
};

/** Can this file still be downloaded (as far as the counter goes)? */
export function fileAvailable(share: Pick<ShareRecord, 'maxDownloads'>, file: Pick<ShareFileRecord, 'downloadCount'>) {
  return file.downloadCount < share.maxDownloads;
}

/**
 * Why a share is (not) usable – reported as the *reason* it ended, not just "deleted", because shares
 * are retired (isDeleted) for three different reasons: used up, expired, or deleted by the uploader.
 */
export function statusOf(
  s: Pick<ShareRecord, 'isDeleted' | 'deletedAt' | 'expiresAt' | 'maxDownloads' | 'files'> & {
    burnAfterReading?: boolean;
    removedAt?: Date | null;
  },
): FileStatus {
  if (s.removedAt) return 'removed';
  // Burn after reading: ANY download (normally the one "everything" download) ends the whole link.
  if (s.burnAfterReading && s.files.some((f) => f.downloadCount > 0)) return 'burned';
  const usedUp = s.files.length > 0 && !s.files.some((f) => fileAvailable(s, f));
  if (usedUp) return 'exhausted'; // every file's downloads are used (the share is retired right after)
  if (s.isDeleted) {
    // Removed by the cleanup job after it expired → "expired" is the honest reason.
    const removedAfterExpiry = s.deletedAt !== null && s.deletedAt.getTime() >= s.expiresAt.getTime();
    return removedAfterExpiry ? 'expired' : 'deleted';
  }
  if (s.expiresAt.getTime() <= Date.now()) return 'expired';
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
    description: row.description,
    thumbnailKey: row.thumbnailPath,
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
    deletedAt: row.deletedAt,
    passwordHash: row.passwordHash,
    deleteKeyHash: row.deleteKeyHash,
    senderName: row.senderName,
    burnAfterReading: row.burnAfterReading,
    encryptedManifest: row.encryptedManifest,
    removedAt: row.removedAt,
    files: row.files.map(mapFile).sort((a, b) => a.position - b.position),
  };
}

/** A file shows its preview only while it can still be downloaded (a used-up file's preview is deleted too). */
export function previewAvailable(s: Pick<ShareRecord, 'maxDownloads'>, f: Pick<ShareFileRecord, 'thumbnailKey' | 'downloadCount'>) {
  return f.thumbnailKey !== null && fileAvailable(s, f);
}

/** Every stored blob of a file: the file itself and its preview picture. */
export function blobKeys(f: Pick<ShareFileRecord, 'storageKey' | 'thumbnailKey'>): string[] {
  return f.thumbnailKey ? [f.storageKey, f.thumbnailKey] : [f.storageKey];
}

export function toInfo(s: ShareRecord): ShareInfoDTO {
  return {
    token: s.token,
    files: s.files.map((f) => ({
      id: f.id,
      originalName: f.originalName,
      mimeType: f.mimeType,
      size: f.size,
      description: f.description,
      hasPreview: previewAvailable(s, f),
      downloadCount: f.downloadCount,
      remainingDownloads: Math.max(s.maxDownloads - f.downloadCount, 0),
    })),
    fileCount: s.files.length,
    totalSize: s.files.reduce((sum, f) => sum + f.size, 0),
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    maxDownloads: s.maxDownloads,
    passwordProtected: s.passwordHash !== null,
    senderName: s.senderName,
    burnAfterReading: s.burnAfterReading,
    encrypted: s.encryptedManifest !== null,
    encryptedManifest: s.encryptedManifest,
    status: statusOf(s),
  };
}

export type NewShareFile = {
  originalName: string;
  mimeType: string;
  size: number;
  storageKey: string;
  description?: string | null;
  thumbnailKey?: string | null;
};

export async function create(input: {
  token: string;
  files: NewShareFile[];
  expiresAt?: Date;
  maxDownloads?: number;
  passwordHash?: string | null;
  deleteKeyHash?: string | null;
  senderName?: string | null;
  burnAfterReading?: boolean;
  encryptedManifest?: string | null;
}): Promise<ShareRecord> {
  const expiresAt = input.expiresAt ?? new Date(Date.now() + env.DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000);
  try {
    // Share + all its files in one statement (Prisma "nested create" runs in a transaction).
    const row = await prisma.share.create({
      data: {
        token: input.token,
        expiresAt,
        maxDownloads: input.burnAfterReading ? 1 : (input.maxDownloads ?? env.DEFAULT_MAX_DOWNLOADS),
        burnAfterReading: input.burnAfterReading ?? false,
        passwordHash: input.passwordHash ?? null,
        deleteKeyHash: input.deleteKeyHash ?? null,
        senderName: input.senderName ?? null,
        encryptedManifest: input.encryptedManifest ?? null,
        files: {
          create: input.files.map((f, position) => ({
            position,
            originalName: f.originalName,
            fileSize: BigInt(f.size),
            mimeType: f.mimeType,
            storagePath: f.storageKey,
            description: f.description ?? null,
            thumbnailPath: f.thumbnailKey ?? null,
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

/** Several shares at once (unknown tokens are simply absent from the result). */
export async function getMany(tokens: string[]): Promise<ShareRecord[]> {
  if (tokens.length === 0) return [];
  const rows = await prisma.share.findMany({ where: { token: { in: tokens } }, include: { files: true } });
  return rows.map(mapShare);
}

/**
 * Bytes of files still kept on the server: files of live shares that have downloads left. (Used-up files
 * and deleted/burned shares have had their blobs removed. Expired shares count until the cleanup job
 * removes them, because their files are still on disk.) Preview pictures (≤ 256 KB each) are not counted.
 */
export async function storedBytes(): Promise<number> {
  const rows = await prisma.$queryRaw<{ total: bigint | null }[]>`
    SELECT SUM(sf."fileSize")::bigint AS total
    FROM "share_files" AS sf
    JOIN "shares" AS s ON s."id" = sf."shareId"
    WHERE NOT s."isDeleted" AND sf."downloadCount" < s."maxDownloads"
  `;
  return Number(rows[0]?.total ?? 0);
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
