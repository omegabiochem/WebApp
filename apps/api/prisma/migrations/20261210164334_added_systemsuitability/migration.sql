-- CreateEnum
CREATE TYPE "public"."SystemSuitabilityChapter" AS ENUM ('USP_60', 'USP_61', 'USP_62');

-- CreateEnum
CREATE TYPE "public"."SystemSuitabilityResult" AS ENUM ('PASS', 'FAIL');

-- AlterEnum
ALTER TYPE "public"."FormType" ADD VALUE 'SYSTEM_SUITABILITY';

-- CreateTable
CREATE TABLE "public"."SystemSuitabilityReportDetails" (
    "reportId" TEXT NOT NULL,
    "sourceReportId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "chapter" "public"."SystemSuitabilityChapter" NOT NULL,
    "client" TEXT,
    "description" TEXT,
    "lotNo" TEXT,
    "sourceFormNumber" TEXT NOT NULL,
    "sourceReportNumber" TEXT,
    "testReference" TEXT NOT NULL,
    "testSopNo" TEXT NOT NULL,
    "dateTested" DATE,
    "dateCompleted" DATE,
    "result" "public"."SystemSuitabilityResult",
    "organisms" JSONB NOT NULL,
    "comments" TEXT NOT NULL DEFAULT '',
    "testedBy" TEXT,
    "testedByUserId" TEXT,
    "testedDate" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewedByUserId" TEXT,
    "reviewedDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSuitabilityReportDetails_pkey" PRIMARY KEY ("reportId")
);

-- CreateTable
CREATE TABLE "public"."SystemSuitabilitySequence" (
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SystemSuitabilitySequence_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE UNIQUE INDEX "SystemSuitabilityReportDetails_requestId_key" ON "public"."SystemSuitabilityReportDetails"("requestId");

-- CreateIndex
CREATE INDEX "SystemSuitabilityReportDetails_sourceReportId_chapter_idx" ON "public"."SystemSuitabilityReportDetails"("sourceReportId", "chapter");

-- AddForeignKey
ALTER TABLE "public"."SystemSuitabilityReportDetails" ADD CONSTRAINT "SystemSuitabilityReportDetails_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."SystemSuitabilityReportDetails" ADD CONSTRAINT "SystemSuitabilityReportDetails_sourceReportId_fkey" FOREIGN KEY ("sourceReportId") REFERENCES "public"."Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
