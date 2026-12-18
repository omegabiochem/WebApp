-- AlterEnum
ALTER TYPE "public"."FormType" ADD VALUE 'ENVIRONMENTAL';

-- AlterTable
ALTER TABLE "public"."DashboardReport" ADD COLUMN     "environmentalSamples" JSONB;

-- CreateTable
CREATE TABLE "public"."EnvironmentalDetails" (
    "reportId" TEXT NOT NULL,
    "client" TEXT,
    "dateSent" TIMESTAMP(3),
    "dateTested" TIMESTAMP(3),
    "samples" JSONB NOT NULL DEFAULT '[]',
    "comments" TEXT,
    "corrections" JSONB,
    "status" "public"."ReportStatus" NOT NULL DEFAULT 'DRAFT',
    "lockedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "footerRevNo" TEXT,
    "footerDateEffective" TIMESTAMP(3),

    CONSTRAINT "EnvironmentalDetails_pkey" PRIMARY KEY ("reportId")
);

-- AddForeignKey
ALTER TABLE "public"."EnvironmentalDetails" ADD CONSTRAINT "EnvironmentalDetails_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
