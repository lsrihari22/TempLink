-- AlterTable
ALTER TABLE "public"."shares" ADD COLUMN     "removedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "public"."reports" (
    "id" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reports_shareId_idx" ON "public"."reports"("shareId");

-- CreateIndex
CREATE INDEX "reports_resolvedAt_idx" ON "public"."reports"("resolvedAt");

-- AddForeignKey
ALTER TABLE "public"."reports" ADD CONSTRAINT "reports_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "public"."shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;
