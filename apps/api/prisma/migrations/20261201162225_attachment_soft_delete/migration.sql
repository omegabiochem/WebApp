-- AlterTable
ALTER TABLE "public"."Attachment" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT;

-- AlterTable
ALTER TABLE "public"."ChemistryAttachment" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT;

-- CreateIndex
CREATE INDEX "Attachment_reportId_deletedAt_idx" ON "public"."Attachment"("reportId", "deletedAt");

-- CreateIndex
CREATE INDEX "ChemistryAttachment_chemistryId_deletedAt_idx" ON "public"."ChemistryAttachment"("chemistryId", "deletedAt");
