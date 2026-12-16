-- AlterTable
ALTER TABLE "public"."IdentificationReport" ADD COLUMN     "corrections" JSONB;

-- AlterTable
ALTER TABLE "public"."SystemSuitabilityReportDetails" ADD COLUMN     "corrections" JSONB;
