-- AlterTable
ALTER TABLE "public"."SystemSuitabilityReportDetails" ADD COLUMN     "sysLoginNumber" TEXT;

-- CreateTable
CREATE TABLE "public"."SystemSuitabilityLogin" (
    "sourceReportId" TEXT NOT NULL,
    "loginNumber" TEXT NOT NULL,
    "lastReportIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemSuitabilityLogin_pkey" PRIMARY KEY ("sourceReportId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SystemSuitabilityLogin_loginNumber_key" ON "public"."SystemSuitabilityLogin"("loginNumber");

-- CreateIndex
CREATE INDEX "SystemSuitabilityReportDetails_sysLoginNumber_idx" ON "public"."SystemSuitabilityReportDetails"("sysLoginNumber");

-- AddForeignKey
ALTER TABLE "public"."SystemSuitabilityReportDetails" ADD CONSTRAINT "SystemSuitabilityReportDetails_sysLoginNumber_fkey" FOREIGN KEY ("sysLoginNumber") REFERENCES "public"."SystemSuitabilityLogin"("loginNumber") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "public"."SystemSuitabilityLogin" ADD CONSTRAINT "SystemSuitabilityLogin_sourceReportId_fkey" FOREIGN KEY ("sourceReportId") REFERENCES "public"."Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
