-- CreateTable
CREATE TABLE "public"."IdentificationReport" (
    "id" TEXT NOT NULL,
    "reportNumber" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "sourceReportId" TEXT NOT NULL,
    "sourceFormNumber" TEXT NOT NULL,
    "sourceReportNumber" TEXT,
    "clientCode" TEXT,
    "client" TEXT,
    "description" TEXT,
    "lotNo" TEXT,
    "formulaNo" TEXT,
    "dateSent" TIMESTAMP(3),
    "dateTested" DATE,
    "dateCompleted" DATE,
    "testReference" TEXT NOT NULL DEFAULT '',
    "idKitLotNo" TEXT NOT NULL DEFAULT '',
    "idKitExpiryDate" DATE,
    "orderNo" TEXT NOT NULL DEFAULT '',
    "idKit" TEXT NOT NULL DEFAULT '',
    "gramStain" TEXT NOT NULL DEFAULT '',
    "result" TEXT NOT NULL DEFAULT '',
    "confidenceLevel" TEXT NOT NULL DEFAULT '',
    "comments" TEXT NOT NULL DEFAULT '',
    "status" "public"."ReportStatus" NOT NULL DEFAULT 'UNDER_TESTING_REVIEW',
    "version" INTEGER NOT NULL DEFAULT 1,
    "lockedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdentificationReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."IdentificationReportSequence" (
    "year" INTEGER NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "IdentificationReportSequence_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "public"."IdentificationAttachment" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "reportVersion" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdentificationAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IdentificationReport_reportNumber_key" ON "public"."IdentificationReport"("reportNumber");

-- CreateIndex
CREATE UNIQUE INDEX "IdentificationReport_requestId_key" ON "public"."IdentificationReport"("requestId");

-- CreateIndex
CREATE INDEX "IdentificationReport_sourceReportId_idx" ON "public"."IdentificationReport"("sourceReportId");

-- CreateIndex
CREATE INDEX "IdentificationReport_status_updatedAt_idx" ON "public"."IdentificationReport"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "IdentificationReport_clientCode_idx" ON "public"."IdentificationReport"("clientCode");

-- CreateIndex
CREATE INDEX "IdentificationAttachment_reportId_createdAt_idx" ON "public"."IdentificationAttachment"("reportId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdentificationAttachment_reportId_reportVersion_checksum_key" ON "public"."IdentificationAttachment"("reportId", "reportVersion", "checksum");

-- AddForeignKey
ALTER TABLE "public"."IdentificationReport" ADD CONSTRAINT "IdentificationReport_sourceReportId_fkey" FOREIGN KEY ("sourceReportId") REFERENCES "public"."Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."IdentificationAttachment" ADD CONSTRAINT "IdentificationAttachment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "public"."IdentificationReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
