-- DropForeignKey
ALTER TABLE "public"."reports" DROP CONSTRAINT "reports_shareId_fkey";

-- AlterTable
ALTER TABLE "public"."reports" ADD COLUMN "shareToken" TEXT;
UPDATE "public"."reports" AS r SET "shareToken" = s."token" FROM "public"."shares" AS s WHERE s."id" = r."shareId";
ALTER TABLE "public"."reports" ALTER COLUMN "shareToken" SET NOT NULL,
ALTER COLUMN "shareId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "reports_createdAt_idx" ON "public"."reports"("createdAt");

-- AddForeignKey
ALTER TABLE "public"."reports" ADD CONSTRAINT "reports_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "public"."shares"("id") ON DELETE SET NULL ON UPDATE CASCADE;
