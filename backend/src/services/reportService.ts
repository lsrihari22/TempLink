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

export async function removeShare(token: string): Promise<{ found: boolean; resolved: number }> {
  const share = await get(token);
  if (!share) return { found: false, resolved: 0 };
  const now = new Date();
  const resolved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "shares" WHERE "id" = ${share.id} FOR UPDATE`;
    await tx.share.update({
      where: { id: share.id },
      data: { removedAt: share.removedAt ?? now, isDeleted: true, deletedAt: share.deletedAt ?? now },
    });
    const { count } = await tx.report.updateMany({
      where: { shareToken: token, resolvedAt: null },
      data: { resolvedAt: now, resolution: 'removed' },
    });
    if ((await tx.report.count({ where: { shareToken: token, resolution: 'removed' } })) === 0) {
      await tx.report.create({
        data: { shareId: share.id, shareToken: token, reason: 'admin', resolvedAt: now, resolution: 'removed' },
      });
    }
    return count;
  });
  for (const key of share.files.flatMap(blobKeys)) {
    await storageService.delete(key).catch((e) => console.error('blob delete failed:', e));
  }
  return { found: true, resolved };
}

export async function purgeOldReports(olderThan: Date): Promise<number> {
  const { count } = await prisma.report.deleteMany({
    where: { createdAt: { lte: olderThan }, OR: [{ shareId: null }, { resolvedAt: { not: null } }, { share: { isDeleted: true } }] },
  });
  return count;
}

export async function dismissReports(token: string): Promise<{ found: boolean; resolved: number }> {
  const { count } = await prisma.report.updateMany({
    where: { shareToken: token, resolvedAt: null },
    data: { resolvedAt: new Date(), resolution: 'dismissed' },
  });
  const found = count > 0 || (await prisma.share.count({ where: { token } })) > 0;
  return { found, resolved: count };
}
