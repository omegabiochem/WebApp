-- CreateTable
CREATE TABLE "public"."ClientLabReportRelease" (
    "kind" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "clientCode" TEXT NOT NULL,
    "reportVersion" INTEGER NOT NULL,
    "signedAttachmentId" TEXT,
    "releasedBy" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientLabReportRelease_pkey" PRIMARY KEY ("kind","reportId")
);

-- CreateIndex
CREATE INDEX "ClientLabReportRelease_clientCode_releasedAt_idx" ON "public"."ClientLabReportRelease"("clientCode", "releasedAt");
