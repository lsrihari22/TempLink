import type { Prisma } from '@prisma/client';
import { prisma } from '../database/client.js';
import { storageService } from './storageService.js';
import { blobKeys, get, getMany, statusOf, type FileStatus } from './fileService.js';

export const REPORT_REASONS = ['illegal', 'malware', 'copyright', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const MAX_REPORT_DETAILS_LENGTH = 500;

export type ReportedShare = {
  token: string;
  status: FileStatus | 'missing';
  createdAt: Date | null;
  expiresAt: Date | null;
  fileCount: number;
  totalSize: number;
  passwordProtected: boolean;
  encrypted: boolean;
  burnAfterReading: boolean;
  files: { name: string; mimeType: string; size: number }[];
  reports: { id: string; reason: string; details: string | null; createdAt: Date }[];
};

export async function addReport(share: { id: string; token: string }, reason: ReportReason, details: string | null): Promise<void> {
  await prisma.report.create({ data: { shareId: share.id, shareToken: share.token, reason, details } });
}

export async function openReports(): Promise<ReportedShare[]> {
  const rows = await prisma.report.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: 'desc' } });
  const byToken = new Map<string, typeof rows>();
  for (const row of rows) byToken.set(row.shareToken, [...(byToken.get(row.shareToken) ?? []), row]);
  const shares = new Map((await getMany([...byToken.keys()])).map((s) => [s.token, s]));
  return [...byToken].map(([token, reports]) => {
    const share = shares.get(token);
    const files = share?.files ?? [];
    const encrypted = share ? share.encryptedManifest !== null : false;
    return {
      token,
      status: share ? statusOf(share) : ('missing' as const),
      createdAt: share?.createdAt ?? null,
      expiresAt: share?.expiresAt ?? null,
      fileCount: files.length,
      totalSize: files.reduce((sum, f) => sum + f.size, 0),
      passwordProtected: share ? share.passwordHash !== null : false,
      encrypted,
      burnAfterReading: share?.burnAfterReading ?? false,
      files: encrypted ? [] : files.map((f) => ({ name: f.originalName, mimeType: f.mimeType, size: f.size })),
      reports: reports.map((r) => ({ id: r.id, reason: r.reason, details: r.details, createdAt: r.createdAt })),
    };
  });
}

async function lockShare(tx: Prisma.TransactionClient, token: string) {
  const rows = await tx.$queryRaw<{ id: string; removedAt: Date | null; deletedAt: Date | null }[]>`
    SELECT "id", "removedAt", "deletedAt" FROM "shares" WHERE "token" = ${token} FOR UPDATE
  `;
  return rows[0] ?? null;
}

async function closeAsRemoved(tx: Prisma.TransactionClient, token: string): Promise<number> {
  const { count } = await tx.report.updateMany({
    where: { shareToken: token, resolvedAt: null },
    data: { resolvedAt: new Date(), resolution: 'removed' },
  });
  return count;
}

export async function removeShare(token: string): Promise<{ found: boolean; resolved: number; failedFiles: number }> {
  const share = await get(token);
  if (!share) return { found: false, resolved: 0, failedFiles: 0 };

  const marked = await prisma.$transaction(async (tx) => {
    const locked = await lockShare(tx, token);
    if (!locked) return false;
    const now = new Date();
    await tx.share.update({
      where: { id: locked.id },
      data: { removedAt: locked.removedAt ?? now, isDeleted: true, deletedAt: locked.deletedAt ?? now },
    });
    const recorded = await tx.report.count({
      where: { shareToken: token, OR: [{ resolution: 'removed' }, { resolvedAt: null }] },
    });
    if (recorded === 0) {
      await tx.report.create({
        data: { shareId: locked.id, shareToken: token, reason: 'admin', resolvedAt: now, resolution: 'removed' },
      });
    }
    return true;
  });
  if (!marked) return { found: false, resolved: 0, failedFiles: 0 };

  let failedFiles = 0;
  for (const file of share.files) {
    let failed = false;
    for (const key of blobKeys(file)) {
      await storageService.delete(key).catch((e) => {
        console.error('blob delete failed:', e);
        failed = true;
      });
    }
    if (failed) failedFiles += 1;
  }

  const resolved = failedFiles === 0 ? await closeAsRemoved(prisma, token) : 0;
  return { found: true, resolved, failedFiles };
}

export async function purgeShare(token: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const locked = await lockShare(tx, token);
    if (locked?.removedAt) await closeAsRemoved(tx, token);
    await tx.share.delete({ where: { token } });
  });
}

export async function purgeOldReports(olderThan: Date): Promise<number> {
  const { count } = await prisma.report.deleteMany({
    where: { createdAt: { lte: olderThan }, OR: [{ shareId: null }, { resolvedAt: { not: null } }, { share: { isDeleted: true, removedAt: null } }] },
  });
  return count;
}

export async function dismissReports(token: string): Promise<{ found: boolean; removed: boolean; resolved: number }> {
  return prisma.$transaction(async (tx) => {
    const locked = await lockShare(tx, token);
    if (locked?.removedAt) return { found: true, removed: true, resolved: 0 };
    const { count } = await tx.report.updateMany({
      where: { shareToken: token, resolvedAt: null },
      data: { resolvedAt: new Date(), resolution: 'dismissed' },
    });
    return { found: locked !== null || count > 0, removed: false, resolved: count };
  });
}
