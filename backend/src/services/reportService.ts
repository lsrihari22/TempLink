import { prisma } from '../database/client.js';
import { storageService } from './storageService.js';
import { blobKeys, get, getMany, statusOf, type FileStatus } from './fileService.js';

export const REPORT_REASONS = ['illegal', 'malware', 'copyright', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const MAX_REPORT_DETAILS_LENGTH = 500;

export type ReportedShare = {
  token: string;
  status: FileStatus;
  createdAt: Date;
  expiresAt: Date;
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
  const rows = await prisma.share.findMany({
    where: { reports: { some: { resolvedAt: null } } },
    select: { token: true, reports: { where: { resolvedAt: null }, orderBy: { createdAt: 'desc' } } },
  });
  const shares = new Map((await getMany(rows.map((r) => r.token))).map((s) => [s.token, s]));
  return rows
    .flatMap((row) => {
      const share = shares.get(row.token);
      if (!share) return [];
      const encrypted = share.encryptedManifest !== null;
      return [
        {
          token: share.token,
          status: statusOf(share),
          createdAt: share.createdAt,
          expiresAt: share.expiresAt,
          fileCount: share.files.length,
          totalSize: share.files.reduce((sum, f) => sum + f.size, 0),
          passwordProtected: share.passwordHash !== null,
          encrypted,
          burnAfterReading: share.burnAfterReading,
          files: encrypted ? [] : share.files.map((f) => ({ name: f.originalName, mimeType: f.mimeType, size: f.size })),
          reports: row.reports.map((r) => ({ id: r.id, reason: r.reason, details: r.details, createdAt: r.createdAt })),
        },
      ];
    })
    .sort((a, b) => b.reports[0].createdAt.getTime() - a.reports[0].createdAt.getTime());
}

async function resolveReports(shareId: string, resolution: 'removed' | 'dismissed'): Promise<number> {
  const { count } = await prisma.report.updateMany({
    where: { shareId, resolvedAt: null },
    data: { resolvedAt: new Date(), resolution },
  });
  return count;
}

export async function removeShare(token: string): Promise<{ found: boolean; resolved: number }> {
  const share = await get(token);
  if (!share) return { found: false, resolved: 0 };
  const now = new Date();
  await prisma.share.update({
    where: { id: share.id },
    data: { removedAt: share.removedAt ?? now, isDeleted: true, deletedAt: share.deletedAt ?? now },
  });
  for (const key of share.files.flatMap(blobKeys)) {
    await storageService.delete(key).catch((e) => console.error('blob delete failed:', e));
  }
  const resolved = await resolveReports(share.id, 'removed');
  const recorded = await prisma.report.count({ where: { shareId: share.id, resolution: 'removed' } });
  if (recorded === 0) {
    await prisma.report.create({
      data: { shareId: share.id, shareToken: share.token, reason: 'admin', resolvedAt: now, resolution: 'removed' },
    });
  }
  return { found: true, resolved };
}

export async function purgeOldReports(olderThan: Date): Promise<number> {
  const { count } = await prisma.report.deleteMany({
    where: { createdAt: { lte: olderThan }, OR: [{ shareId: null }, { resolvedAt: { not: null } }] },
  });
  return count;
}

export async function dismissReports(token: string): Promise<{ found: boolean; resolved: number }> {
  const share = await prisma.share.findUnique({ where: { token }, select: { id: true } });
  if (!share) return { found: false, resolved: 0 };
  return { found: true, resolved: await resolveReports(share.id, 'dismissed') };
}
