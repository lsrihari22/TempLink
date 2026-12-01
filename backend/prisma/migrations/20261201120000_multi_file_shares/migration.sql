-- Multi-file shares: one link ("share") can contain several files.
-- Hand-written so existing data is KEPT: Prisma's generated version would drop and recreate the table.

-- 1. The old "files" table becomes "shares" (one row per link). Rename its constraint/indexes too,
--    so they match the names Prisma expects for the new model.
ALTER TABLE "public"."files" RENAME TO "shares";
ALTER TABLE "public"."shares" RENAME CONSTRAINT "files_pkey" TO "shares_pkey";
ALTER INDEX "public"."files_token_key" RENAME TO "shares_token_key";
ALTER INDEX "public"."files_expiresAt_idx" RENAME TO "shares_expiresAt_idx";
ALTER INDEX "public"."files_isDeleted_deletedAt_idx" RENAME TO "shares_isDeleted_deletedAt_idx";

-- 2. New table for the files inside a share, each with its own download counter.
CREATE TABLE "public"."share_files" (
    "id" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "originalName" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "downloadCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "share_files_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "share_files_shareId_idx" ON "public"."share_files"("shareId");

ALTER TABLE "public"."share_files" ADD CONSTRAINT "share_files_shareId_fkey"
    FOREIGN KEY ("shareId") REFERENCES "public"."shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Every existing (single-file) share gets its file copied into share_files – links keep working.
INSERT INTO "public"."share_files" ("id", "shareId", "position", "originalName", "fileSize", "mimeType", "storagePath", "downloadCount")
SELECT gen_random_uuid()::text, "id", 0, "originalName", "fileSize", "mimeType", "storagePath", "downloadCount"
FROM "public"."shares";

-- 4. Those columns now live on share_files.
ALTER TABLE "public"."shares"
  DROP COLUMN "originalName",
  DROP COLUMN "fileSize",
  DROP COLUMN "mimeType",
  DROP COLUMN "storagePath",
  DROP COLUMN "downloadCount";
