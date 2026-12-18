import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma.service';
// SYS uses the existing DashboardReport table, but a dedicated sourceType so
// it cannot be confused with a client submission or the original OM report.
export const SYS_DASHBOARD_SOURCE = 'SYSTEM_SUITABILITY';
const SYS_INCLUDE = { systemSuitability: true } satisfies Prisma.ReportInclude;
type SysDashboardReport = Prisma.ReportGetPayload<{
  include: typeof SYS_INCLUDE;
}>;

export function systemSuitabilityDashboardStatus(status: string) {
  if (status === 'UNDER_QA_FINAL_REVIEW') return 'UNDER_QA_REVIEW';
  if (status === 'FINAL_APPROVED') return 'APPROVED';
  return status;
}

// Pass the same transaction that writes the report and its audit history.
export async function syncSystemSuitabilityDashboard(
  tx: Prisma.TransactionClient,
  report: SysDashboardReport,
) {
  const d = report.systemSuitability;
  if (
    !d ||
    report.formType !== 'SYSTEM_SUITABILITY' ||
    report.reportType !== 'SYSTEM_SUITABILITY_REPORT'
  ) {
    throw new Error('Invalid System Suitability dashboard source');
  }
  const source = await tx.report.findUnique({
    where: { id: d.sourceReportId },
    select: {
      microMix: { select: { dateSent: true } },
      microMixWater: { select: { dateSent: true } },
      sterility: { select: { dateSent: true } },
      ape: { select: { dateSent: true } },
      apeValidationReport: { select: { dateSent: true } },
      apeReport: { select: { dateSent: true } },
    },
  });
  const sourceDateSent =
    source?.microMix?.dateSent ??
    source?.microMixWater?.dateSent ??
    source?.sterility?.dateSent ??
    source?.ape?.dateSent ??
    source?.apeValidationReport?.dateSent ??
    source?.apeReport?.dateSent ??
    null;
  const reportNumber = d.sysLoginNumber ?? report.reportNumber;
  const status = systemSuitabilityDashboardStatus(report.status);
  const typeOfTest = d.chapter.replace('_', ' ');
  const data = {
    formType: report.formType,
    // Display the original submission number, NOT the unique internal SYS row number.
    formNumber: d.sourceFormNumber,
    reportNumber,
    prefix: report.prefix,
    clientCode: report.clientCode,
    client: d.client,
    description: d.description,
    lotNo: d.lotNo,
    typeOfTest,
    dateSent: sourceDateSent,
    dateTested: d.dateTested,
    dateCompleted: d.dateCompleted,
    testSopNo: d.testSopNo,
    comments: d.comments,
    testedBy: d.testedBy,
    testedDate: d.testedDate,
    reviewedBy: d.reviewedBy,
    reviewedDate: d.reviewedDate,
    status,
    detailStatus: status,
    version: report.version,
    sourceLockedAt: report.lockedAt,
    sourceCreatedBy: report.createdBy,
    sourceUpdatedBy: report.updatedBy,
    reportNumberAssignedAt: report.ReportnumberAssignedAt,
    reportNumberAssignedBy: report.ReportnumberAssignedBy,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    detailCreatedAt: d.createdAt,
    detailUpdatedAt: d.updatedAt,
    searchableText: [
      reportNumber,
      d.sourceFormNumber,
      d.sourceReportNumber,
      report.formNumber,
      d.client,
      report.clientCode,
      d.description,
      d.lotNo,
      typeOfTest,
      `SYS ${d.chapter.replace('USP_', '')}`,
      d.testReference,
      d.testSopNo,
      d.comments,
      d.result,
      d.testedBy,
      d.reviewedBy,
      status,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
  } satisfies Prisma.DashboardReportUncheckedUpdateInput;
  await tx.dashboardReport.upsert({
    where: {
      sourceType_sourceId: {
        sourceType: SYS_DASHBOARD_SOURCE,
        sourceId: report.id,
      },
    },
    create: { sourceType: SYS_DASHBOARD_SOURCE, sourceId: report.id, ...data },
    update: data,
  });
  // Remove only a stale SYS projection accidentally made by an older rebuild.
  await tx.dashboardReport.deleteMany({
    where: {
      sourceType: 'MICRO_REPORT',
      sourceId: report.id,
      formType: 'SYSTEM_SUITABILITY',
    },
  });
}

// Repair pre-existing SYS reports without renumbering them or modifying their
// signatures/status history. A source-row lock prevents racing a save/sign.
export async function repairSystemSuitabilityDashboard(prisma: PrismaService) {
  const stale = await prisma.$queryRaw<{ id: string }[]>`
    SELECT r."id" FROM "Report" r
    JOIN "SystemSuitabilityReportDetails" d ON d."reportId" = r."id"
    LEFT JOIN "DashboardReport" q ON q."sourceId" = r."id"
      AND q."sourceType" = 'SYSTEM_SUITABILITY'
    WHERE r."formType" = 'SYSTEM_SUITABILITY' AND r."reportType" = 'SYSTEM_SUITABILITY_REPORT'
      AND (q."id" IS NULL OR q."version" <> r."version")
    ORDER BY r."id"
  `;
  for (const { id } of stale) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id" = ${id} FOR UPDATE`;
      const report = await tx.report.findUnique({
        where: { id },
        include: SYS_INCLUDE,
      });
      if (
        report?.systemSuitability &&
        report.formType === 'SYSTEM_SUITABILITY' &&
        report.reportType === 'SYSTEM_SUITABILITY_REPORT'
      ) {
        await syncSystemSuitabilityDashboard(tx, report);
      }
    });
  }
}

@Injectable()
export class DashboardReportSyncService {
  constructor(private readonly prisma: PrismaService) {}

  private jsonOrDbNull(
    value: any,
  ): Prisma.InputJsonValue | typeof Prisma.DbNull {
    if (value === null || value === undefined) {
      return Prisma.DbNull;
    }

    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private enumArrayOrDbNull(
    value: any,
  ): Prisma.InputJsonValue | typeof Prisma.DbNull {
    if (!Array.isArray(value)) {
      return Prisma.DbNull;
    }

    return value.map((x) => String(x));
  }

  private valueToText(value: any): string {
    if (value == null) return '';

    if (
      value === Prisma.DbNull ||
      value === Prisma.JsonNull ||
      value === Prisma.AnyNull
    ) {
      return '';
    }

    if (typeof value === 'string') return value;

    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }

    if (Array.isArray(value)) {
      return value.map((x) => this.valueToText(x)).join(' ');
    }

    if (typeof value === 'object') {
      return Object.values(value)
        .map((x) => this.valueToText(x))
        .join(' ');
    }

    return '';
  }

  private buildSearchText(input: Record<string, any>) {
    return Object.values(input)
      .map((v) => this.valueToText(v))
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }

  private activesToText(value: any): string | null {
    if (value == null) return null;

    const getName = (x: any): string => {
      if (!x || typeof x !== 'object') return '';

      return String(
        x?.name ?? x?.active ?? x?.label ?? x?.title ?? x?.ingredient ?? '',
      ).trim();
    };

    const isSelected = (x: any): boolean => {
      if (!x || typeof x !== 'object') return false;

      return (
        x.selected === true ||
        x.checked === true ||
        x.enabled === true ||
        x.isSelected === true ||
        x.isChecked === true ||
        x.include === true ||
        x.included === true ||
        x.selected === 'true' ||
        x.checked === 'true' ||
        x.enabled === 'true' ||
        x.isSelected === 'true' ||
        x.isChecked === 'true' ||
        x.include === 'true' ||
        x.included === 'true'
      );
    };

    if (typeof value === 'string') {
      const text = value.trim();
      return text ? text : null;
    }

    if (Array.isArray(value)) {
      const selected = value
        .filter((x) => isSelected(x))
        .map((x) => getName(x))
        .filter(Boolean);

      return selected.length ? selected.join(', ') : null;
    }

    if (typeof value === 'object') {
      const selected = Object.values(value)
        .filter((x: any) => isSelected(x))
        .map((x: any) => getName(x))
        .filter(Boolean);

      return selected.length ? selected.join(', ') : null;
    }

    return null;
  }

  private rootMicroData(report: any) {
    return {
      formType: report.formType,
      formNumber: report.formNumber,
      reportNumber: report.reportNumber,
      prefix: report.prefix,
      clientCode: report.clientCode,
      status: String(report.status),
      version: report.version,

      sourceLockedAt: report.lockedAt,
      sourceCreatedBy: report.createdBy,
      sourceUpdatedBy: report.updatedBy,

      reportNumberAssignedAt: report.ReportnumberAssignedAt,
      reportNumberAssignedBy: report.ReportnumberAssignedBy,

      workflowReturnStatus: report.workflowReturnStatus
        ? String(report.workflowReturnStatus)
        : null,
      workflowRequestKind: report.workflowRequestKind,
      workflowRequestedByRole: report.workflowRequestedByRole,
      workflowRequestedAt: report.workflowRequestedAt,

      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    };
  }

  private rootChemistryData(report: any) {
    return {
      formType: report.formType,
      formNumber: report.formNumber,
      reportNumber: report.reportNumber,
      prefix: report.prefix,
      clientCode: report.clientCode,
      status: String(report.status),
      version: report.version,

      sourceLockedAt: report.lockedAt,
      sourceCreatedBy: report.createdBy,
      sourceUpdatedBy: report.updatedBy,

      reportNumberAssignedAt: report.ReportnumberAssignedAt,
      reportNumberAssignedBy: report.ReportnumberAssignedBy,

      workflowReturnStatus: report.workflowReturnStatus
        ? String(report.workflowReturnStatus)
        : null,
      workflowRequestKind: report.workflowRequestKind,
      workflowRequestedByRole: report.workflowRequestedByRole,
      workflowRequestedAt: report.workflowRequestedAt,

      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    };
  }

  async syncMicroReport(reportId: string) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: {
        microMix: true,
        microMixWater: true,
        sterility: true,
        environmental: true,
        ape: true,
      },
    });

    if (!report) {
      await this.removeMicroReport(reportId);
      return;
    }
    // Rebuilds must not turn SYS rows into legacy MICRO_REPORT projections.
    if (
      report.formType === 'SYSTEM_SUITABILITY' &&
      report.reportType === 'SYSTEM_SUITABILITY_REPORT'
    ) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id" = ${reportId} FOR UPDATE`;
        const sys = await tx.report.findUnique({
          where: { id: reportId },
          include: SYS_INCLUDE,
        });
        if (sys?.systemSuitability)
          await syncSystemSuitabilityDashboard(tx, sys);
      });
      return;
    }

    const details =
      report.microMix ??
      report.microMixWater ??
      report.sterility ??
      report.environmental ??
      report.ape ??
      null;

    const client = details?.client ?? null;

    const dashboardData = {
      ...this.rootMicroData(report),

      // Detail common fields
      client,
      dateSent: details?.dateSent ?? null,
      dateTested: (details as any)?.dateTested ?? null,
      dateReceived: null,
      manufactureDate: (details as any)?.manufactureDate ?? null,

      typeOfTest: (details as any)?.typeOfTest ?? null,
      sampleType: (details as any)?.sampleType ?? null,
      formulaNo: (details as any)?.formulaNo ?? null,
      description: (details as any)?.description ?? null,
      lotNo: (details as any)?.lotNo ?? null,
      comments: (details as any)?.comments ?? null,

      testedBy: (details as any)?.testedBy ?? null,
      testedDate: (details as any)?.testedDate ?? null,
      reviewedBy: (details as any)?.reviewedBy ?? null,
      reviewedDate: (details as any)?.reviewedDate ?? null,

      // Root report status is the workflow source of truth.
      detailStatus: String(report.status),
      detailLockedAt: (details as any)?.lockedAt ?? null,
      detailCreatedBy: (details as any)?.createdBy ?? null,
      detailUpdatedBy: (details as any)?.updatedBy ?? null,
      detailCreatedAt: (details as any)?.createdAt ?? null,
      detailUpdatedAt: (details as any)?.updatedAt ?? null,

      corrections: this.jsonOrDbNull((details as any)?.corrections),

      footerRevNo: (details as any)?.footerRevNo ?? null,
      footerDateEffective: (details as any)?.footerDateEffective ?? null,

      environmentalSamples: this.jsonOrDbNull(report.environmental?.samples),
      // MicroMix + MicroMixWater fields
      testSopNo: (details as any)?.testSopNo ?? null,
      preliminaryResults: (details as any)?.preliminaryResults ?? null,
      preliminaryResultsDate: (details as any)?.preliminaryResultsDate ?? null,
      dateCompleted: (details as any)?.dateCompleted ?? null,

      tbc_dilution: (details as any)?.tbc_dilution ?? null,
      tbc_gram: (details as any)?.tbc_gram ?? null,
      tbc_result: (details as any)?.tbc_result ?? null,
      tbc_spec: (details as any)?.tbc_spec ?? null,

      tmy_dilution: (details as any)?.tmy_dilution ?? null,
      tmy_gram: (details as any)?.tmy_gram ?? null,
      tmy_result: (details as any)?.tmy_result ?? null,
      tmy_spec: (details as any)?.tmy_spec ?? null,

      pathogens: this.jsonOrDbNull((details as any)?.pathogens),

      // MicroMixWater-only fields
      idNo: (details as any)?.idNo ?? null,
      samplingDate: (details as any)?.samplingDate ?? null,

      // Sterility fields
      volumeTested: (details as any)?.volumeTested ?? null,
      ftm_turbidity: (details as any)?.ftm_turbidity ?? null,
      scdb_turbidity: (details as any)?.scdb_turbidity ?? null,
      ftm_observation: (details as any)?.ftm_observation ?? null,
      scdb_observation: (details as any)?.scdb_observation ?? null,
      ftm_result: (details as any)?.ftm_result ?? null,
      scdb_result: (details as any)?.scdb_result ?? null,

      // APE fields
      organisms: this.jsonOrDbNull((details as any)?.organisms),

      // Chemistry / COA fields should be null for micro dashboard rows
      sampleDescription: null,
      lotBatchNo: null,
      formulaId: null,
      sampleSize: null,
      numberOfActives: null,
      stabilityNote: null,
      sampleCollected: Prisma.DbNull,
      sampleTypes: Prisma.DbNull,
      testTypes: Prisma.DbNull,
      actives: Prisma.DbNull,
      selectedActivesText: null,
      coaVerification: null,
      coaRows: Prisma.DbNull,
    };

    const searchableText = this.buildSearchText({
      sourceType: 'MICRO_REPORT',
      sourceId: report.id,
      ...dashboardData,
    });

    const createData = {
      sourceType: 'MICRO_REPORT',
      sourceId: report.id,
      ...dashboardData,
      searchableText,
    } satisfies Prisma.DashboardReportUncheckedCreateInput;

    const updateData = {
      ...dashboardData,
      searchableText,
    } satisfies Prisma.DashboardReportUncheckedUpdateInput;

    await this.prisma.dashboardReport.upsert({
      where: {
        sourceType_sourceId: {
          sourceType: 'MICRO_REPORT',
          sourceId: report.id,
        },
      },
      create: createData,
      update: updateData,
    });
  }

  async syncChemistryReport(chemistryId: string) {
    const report = await this.prisma.chemistryReport.findUnique({
      where: { id: chemistryId },
      include: {
        chemistryMix: true,
        coa: true,
      },
    });

    if (!report) {
      await this.removeChemistryReport(chemistryId);
      return;
    }

    const details = report.chemistryMix ?? report.coa ?? null;

    const client = details?.client ?? null;
    const actives = (details as any)?.actives ?? null;
    const selectedActivesText = this.activesToText(actives);

    const sampleDescription = (details as any)?.sampleDescription ?? null;
    const lotBatchNo = (details as any)?.lotBatchNo ?? null;
    const formulaId = (details as any)?.formulaId ?? null;

    const dashboardData = {
      ...this.rootChemistryData(report),

      // Detail common fields
      client,
      dateSent: details?.dateSent ?? null,
      dateTested: (details as any)?.testedDate ?? null,
      dateReceived: (details as any)?.dateReceived ?? null,
      manufactureDate: (details as any)?.manufactureDate ?? null,

      // Common aliases for dashboard columns/search
      typeOfTest: null,
      sampleType: null,
      formulaNo: formulaId,
      description: sampleDescription,
      lotNo: lotBatchNo,
      comments: (details as any)?.comments ?? null,

      testedBy: (details as any)?.testedBy ?? null,
      testedDate: (details as any)?.testedDate ?? null,
      reviewedBy: (details as any)?.reviewedBy ?? null,
      reviewedDate: (details as any)?.reviewedDate ?? null,

      // Root report status is the workflow source of truth.
      detailStatus: String(report.status),
      detailLockedAt: (details as any)?.lockedAt ?? null,
      detailCreatedBy: (details as any)?.createdBy ?? null,
      detailUpdatedBy: (details as any)?.updatedBy ?? null,
      detailCreatedAt: (details as any)?.createdAt ?? null,
      detailUpdatedAt: (details as any)?.updatedAt ?? null,

      corrections: this.jsonOrDbNull((details as any)?.corrections),

      footerRevNo: (details as any)?.footerRevNo ?? null,
      footerDateEffective: (details as any)?.footerDateEffective ?? null,

      environmentalSamples: Prisma.DbNull,
      // Micro fields should be null for chemistry dashboard rows
      testSopNo: null,
      preliminaryResults: null,
      preliminaryResultsDate: null,
      dateCompleted: null,

      tbc_dilution: null,
      tbc_gram: null,
      tbc_result: null,
      tbc_spec: null,

      tmy_dilution: null,
      tmy_gram: null,
      tmy_result: null,
      tmy_spec: null,
      pathogens: Prisma.DbNull,
      idNo: null,
      samplingDate: null,

      // Sterility fields should be null for chemistry dashboard rows
      volumeTested: null,
      ftm_turbidity: null,
      scdb_turbidity: null,
      ftm_observation: null,
      scdb_observation: null,
      ftm_result: null,
      scdb_result: null,

      // APE fields should be null for chemistry dashboard rows
      organisms: Prisma.DbNull,

      // Chemistry / COA fields
      sampleDescription,
      lotBatchNo,
      formulaId,
      sampleSize: (details as any)?.sampleSize ?? null,
      numberOfActives: (details as any)?.numberOfActives ?? null,
      stabilityNote: (details as any)?.stabilityNote ?? null,

      sampleCollected: this.enumArrayOrDbNull(
        (details as any)?.sampleCollected,
      ),
      sampleTypes: this.enumArrayOrDbNull((details as any)?.sampleTypes),
      testTypes: this.enumArrayOrDbNull((details as any)?.testTypes),
      actives: this.jsonOrDbNull(actives),
      selectedActivesText,

      coaVerification: (details as any)?.coaVerification ?? null,
      coaRows: this.jsonOrDbNull((details as any)?.coaRows),
    };

    const searchableText = this.buildSearchText({
      sourceType: 'CHEMISTRY_REPORT',
      sourceId: report.id,
      ...dashboardData,
    });

    const createData = {
      sourceType: 'CHEMISTRY_REPORT',
      sourceId: report.id,
      ...dashboardData,
      searchableText,
    } satisfies Prisma.DashboardReportUncheckedCreateInput;

    const updateData = {
      ...dashboardData,
      searchableText,
    } satisfies Prisma.DashboardReportUncheckedUpdateInput;

    await this.prisma.dashboardReport.upsert({
      where: {
        sourceType_sourceId: {
          sourceType: 'CHEMISTRY_REPORT',
          sourceId: report.id,
        },
      },
      create: createData,
      update: updateData,
    });
  }

  private async assertDashboardSnapshot(
    sourceType: 'MICRO_REPORT' | 'CHEMISTRY_REPORT',
    sourceId: string,
    expectedStatus: string,
    expectedVersion: number,
  ) {
    const row = await this.prisma.dashboardReport.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType,
          sourceId,
        },
      },
      select: {
        status: true,
        version: true,
      },
    });

    if (
      !row ||
      row.status !== expectedStatus ||
      row.version !== expectedVersion
    ) {
      throw new Error(
        `Dashboard synchronization mismatch for ${sourceType}:${sourceId}. ` +
          `Expected ${expectedStatus}/${expectedVersion}, received ` +
          `${row?.status ?? 'MISSING'}/${row?.version ?? 'MISSING'}`,
      );
    }
  }

  async syncMicroReportAndVerify(reportId: string) {
    const source = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: {
        status: true,
        version: true,
        updatedAt: true,
        workflowReturnStatus: true,
        workflowRequestKind: true,
        workflowRequestedByRole: true,
        workflowRequestedAt: true,
      },
    });

    if (!source) {
      await this.removeMicroReport(reportId);
      return;
    }

    try {
      await this.syncMicroReport(reportId);
    } catch (error) {
      const fallback = await this.prisma.dashboardReport.updateMany({
        where: {
          sourceType: 'MICRO_REPORT',
          sourceId: reportId,
        },
        data: {
          status: String(source.status),
          detailStatus: String(source.status),
          version: source.version,
          updatedAt: source.updatedAt,
          workflowReturnStatus: source.workflowReturnStatus
            ? String(source.workflowReturnStatus)
            : null,
          workflowRequestKind: source.workflowRequestKind,
          workflowRequestedByRole: source.workflowRequestedByRole,
          workflowRequestedAt: source.workflowRequestedAt,
        },
      });

      if (fallback.count === 0) throw error;
    }

    await this.assertDashboardSnapshot(
      'MICRO_REPORT',
      reportId,
      String(source.status),
      source.version,
    );
  }

  async syncChemistryReportAndVerify(chemistryId: string) {
    const source = await this.prisma.chemistryReport.findUnique({
      where: { id: chemistryId },
      select: {
        status: true,
        version: true,
        updatedAt: true,
        workflowReturnStatus: true,
        workflowRequestKind: true,
        workflowRequestedByRole: true,
        workflowRequestedAt: true,
      },
    });

    if (!source) {
      await this.removeChemistryReport(chemistryId);
      return;
    }

    try {
      await this.syncChemistryReport(chemistryId);
    } catch (error) {
      const fallback = await this.prisma.dashboardReport.updateMany({
        where: {
          sourceType: 'CHEMISTRY_REPORT',
          sourceId: chemistryId,
        },
        data: {
          status: String(source.status),
          detailStatus: String(source.status),
          version: source.version,
          updatedAt: source.updatedAt,
          workflowReturnStatus: source.workflowReturnStatus
            ? String(source.workflowReturnStatus)
            : null,
          workflowRequestKind: source.workflowRequestKind,
          workflowRequestedByRole: source.workflowRequestedByRole,
          workflowRequestedAt: source.workflowRequestedAt,
        },
      });

      if (fallback.count === 0) throw error;
    }

    await this.assertDashboardSnapshot(
      'CHEMISTRY_REPORT',
      chemistryId,
      String(source.status),
      source.version,
    );
  }

  async removeMicroReport(reportId: string) {
    await this.prisma.dashboardReport.deleteMany({
      where: {
        sourceType: { in: ['MICRO_REPORT', SYS_DASHBOARD_SOURCE] },
        sourceId: reportId,
      },
    });
  }

  async removeChemistryReport(chemistryId: string) {
    await this.prisma.dashboardReport.deleteMany({
      where: {
        sourceType: 'CHEMISTRY_REPORT',
        sourceId: chemistryId,
      },
    });
  }

  async rebuildAll() {
    // Do not delete the dashboard table first. Each sync method already uses
    // upsert, so rebuilding can safely repair missing/stale snapshots while
    // users continue working.
    const microReports = await this.prisma.report.findMany({
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    for (const r of microReports) {
      await this.syncMicroReport(r.id);
    }

    const chemistryReports = await this.prisma.chemistryReport.findMany({
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    for (const r of chemistryReports) {
      await this.syncChemistryReport(r.id);
    }

    return {
      micro: microReports.length,
      chemistry: chemistryReports.length,
      total: microReports.length + chemistryReports.length,
    };
  }
}
