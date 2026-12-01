-- Password protection + lifecycle tracking

-- AlterTable
ALTER TABLE "public"."files"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "lastDownloadAt" TIMESTAMP(3),
  ADD COLUMN "passwordHash" TEXT;

-- Backfill: rows that were already soft-deleted get a deletedAt so the purge window works.
UPDATE "public"."files" SET "deletedAt" = NOW() WHERE "isDeleted" = true AND "deletedAt" IS NULL;

-- The unique index on "token" already covers lookups; drop the redundant one.
DROP INDEX IF EXISTS "public"."files_token_idx";

-- CreateIndex
CREATE INDEX "files_isDeleted_deletedAt_idx" ON "public"."files"("isDeleted", "deletedAt");
