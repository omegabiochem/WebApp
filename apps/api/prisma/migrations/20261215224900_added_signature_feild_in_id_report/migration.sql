-- AlterTable
ALTER TABLE "public"."IdentificationReport" ADD COLUMN     "reviewedBy" TEXT,
ADD COLUMN     "reviewedByUserId" TEXT,
ADD COLUMN     "reviewedDate" TIMESTAMP(3),
ADD COLUMN     "testedBy" TEXT,
ADD COLUMN     "testedByUserId" TEXT,
ADD COLUMN     "testedDate" TIMESTAMP(3);
