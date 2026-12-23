import { prisma } from '../database/client.js';
import { storageService } from '../services/storageService.js';
import { purgeOldReports } from '../services/reportService.js';
import { env } from '../env.js';

type CleanupOptions = {
  intervalMs: number;
  batchSize: number;
  softDeleteOnly: boolean;
  purgeAfterHours: number;
  downloadGraceMinutes: number;
  tmpMaxAgeHours: number;
  reportRetentionDays: number;
};

type CleanupStats = {
  scannedExpired: number;
  scannedExhausted: number;
  scannedPurge: number;
  blobDeleted: number;
  markedDeleted: number;
  purged: number;
  reportsPurged: number;
  tmpSwept: number;
  errors: number;
};

/** What the cleanup needs to know about a share: its token and where its files' bytes are. */
type ShareBlobs = { token: string; storagePaths: string[] };

const defaultOptions: CleanupOptions = {
  intervalMs: env.CLEANUP_INTERVAL_MS,
  batchSize: env.CLEANUP_BATCH_SIZE,
  softDeleteOnly: env.CLEANUP_SOFT_DELETE_ONLY,
  purgeAfterHours: env.CLEANUP_PURGE_AFTER_HOURS,
  downloadGraceMinutes: env.CLEANUP_DOWNLOAD_GRACE_MINUTES,
  tmpMaxAgeHours: env.CLEANUP_TMP_MAX_AGE_HOURS,
  reportRetentionDays: env.REPORT_RETENTION_DAYS,
};

let timer: NodeJS.Timeout | null = null;
let isRunning = false;
let currentRun: Promise<void> | null = null;
let opts: CleanupOptions = { ...defaultOptions };

export function startCleanup(overrides?: Partial<CleanupOptions>) {
  if (timer) return;
  opts = { ...defaultOptions, ...(overrides || {}) };
  currentRun = runOnce().then(() => {}, () => {});
  timer = setInterval(() => {
    if (isRunning) return;
    currentRun = runOnce().then(() => {}, () => {});
  }, Math.max(10_000, opts.intervalMs));
  timer.unref();
}

export async function stopCleanup() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (currentRun) {
    try {
      await currentRun;
    } catch {
      /* ignore */
    }
    currentRun = null;
  }
}

/** Each file's own blob plus its preview picture, if it has one. */
const withPaths = (rows: { token: string; files: { storagePath: string; thumbnailPath: string | null }[] }[]): ShareBlobs[] =>
  rows.map((r) => ({
    token: r.token,
    storagePaths: r.files.flatMap((f) => (f.thumbnailPath ? [f.storagePath, f.thumbnailPath] : [f.storagePath])),
  }));
const FILE_PATHS = { select: { storagePath: true, thumbnailPath: true } } as const;

export async function runOnce(): Promise<CleanupStats> {
  const stats: CleanupStats = {
    scannedExpired: 0,
    scannedExhausted: 0,
    scannedPurge: 0,
    blobDeleted: 0,
    markedDeleted: 0,
    purged: 0,
    reportsPurged: 0,
    tmpSwept: 0,
    errors: 0,
  };
  if (isRunning) return stats;
  isRunning = true;
  const started = Date.now();

  try {
    const now = new Date();
    // Never touch a share whose download started recently: its stream may still be open.
    const graceCutoff = new Date(Date.now() - opts.downloadGraceMinutes * 60_000);
    const purgeBefore = new Date(Date.now() - opts.purgeAfterHours * 3_600_000);
    const notDownloadingNow = { OR: [{ lastDownloadAt: null }, { lastDownloadAt: { lt: graceCutoff } }] };

    // 1) Expired shares
    while (true) {
      const rows = await prisma.share.findMany({
        where: { isDeleted: false, expiresAt: { lte: now }, ...notDownloadingNow },
        select: { token: true, files: FILE_PATHS },
        take: opts.batchSize,
        orderBy: { expiresAt: 'asc' },
      });
      if (!rows.length) break;
      stats.scannedExpired += rows.length;
      const ok = await processBatch(withPaths(rows), stats, 'mark');
      if (rows.length < opts.batchSize || ok === 0) break; // ok === 0: nothing progressed, avoid spinning
    }

    // 2) Shares where EVERY file has used up its downloads, or burn-after-reading shares downloaded once
    //    (the download route normally retires these itself; this catches e.g. a crash in between)
    while (true) {
      const tokens = await prisma.$queryRaw<{ token: string }[]>`
        SELECT s."token" FROM "shares" s
        WHERE NOT s."isDeleted"
          AND (
            NOT EXISTS (
              SELECT 1 FROM "share_files" f WHERE f."shareId" = s."id" AND f."downloadCount" < s."maxDownloads"
            )
            OR (
              s."burnAfterReading"
              AND EXISTS (SELECT 1 FROM "share_files" f WHERE f."shareId" = s."id" AND f."downloadCount" > 0)
            )
          )
          AND (s."lastDownloadAt" IS NULL OR s."lastDownloadAt" < ${graceCutoff})
        ORDER BY s."createdAt" ASC
        LIMIT ${opts.batchSize}
      `;
      if (!tokens.length) break;
      const rows = await prisma.share.findMany({
        where: { token: { in: tokens.map((t) => t.token) } },
        select: { token: true, files: FILE_PATHS },
      });
      stats.scannedExhausted += rows.length;
      const ok = await processBatch(withPaths(rows), stats, 'mark');
      if (tokens.length < opts.batchSize || ok === 0) break;
    }

    // 3) Purge old tombstone rows (optional); their files rows go too (ON DELETE CASCADE)
    if (!opts.softDeleteOnly) {
      while (true) {
        const rows = await prisma.share.findMany({
          where: { isDeleted: true, deletedAt: { lte: purgeBefore } },
          select: { token: true, files: FILE_PATHS },
          take: opts.batchSize,
          orderBy: { deletedAt: 'asc' },
        });
        if (!rows.length) break;
        stats.scannedPurge += rows.length;
        const ok = await processBatch(withPaths(rows), stats, 'purge');
        if (rows.length < opts.batchSize || ok === 0) break;
      }
    }

    stats.reportsPurged = await purgeOldReports(new Date(Date.now() - opts.reportRetentionDays * 86_400_000));

    // 4) Orphaned half-uploads
    stats.tmpSwept = await storageService.sweepTmp(opts.tmpMaxAgeHours * 3_600_000);
  } catch (err) {
    stats.errors += 1;
    console.error('cleanup run error:', err);
  } finally {
    isRunning = false;
    console.log(
      `cleanup: expired=${stats.scannedExpired} exhausted=${stats.scannedExhausted} purge=${stats.scannedPurge} ` +
        `blobDeleted=${stats.blobDeleted} marked=${stats.markedDeleted} purged=${stats.purged} reportsPurged=${stats.reportsPurged} ` +
        `tmpSwept=${stats.tmpSwept} errors=${stats.errors} elapsedMs=${Date.now() - started}`,
    );
  }
  return stats;
}

/** Deletes every blob of each share, then marks or purges the row. Returns how many shares succeeded. */
async function processBatch(shares: ShareBlobs[], stats: CleanupStats, action: 'mark' | 'purge'): Promise<number> {
  let succeeded = 0;
  for (const share of shares) {
    try {
      for (const storagePath of share.storagePaths) {
        await storageService.delete(storagePath); // ENOENT is already treated as success
        stats.blobDeleted += 1;
      }
      if (action === 'purge') {
        await prisma.share.delete({ where: { token: share.token } });
        stats.purged += 1;
      } else {
        await prisma.share.update({ where: { token: share.token }, data: { isDeleted: true, deletedAt: new Date() } });
        stats.markedDeleted += 1;
      }
      succeeded += 1;
    } catch (err) {
      stats.errors += 1;
      console.error('cleanup item error:', { token: share.token, err });
    }
  }
  return succeeded;
}
