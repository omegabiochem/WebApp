import { ForbiddenException, Injectable } from '@nestjs/common';
import { FormType, Prisma, ReportStatus, UserRole } from '@prisma/client';
import { PrismaService } from 'prisma/prisma.service';
import {
  DashboardReportSyncService,
  repairSystemSuitabilityDashboard,
  SYS_DASHBOARD_SOURCE,
} from '../dashboard-report-sync.service.js';
// import {
//   CHEMISTRY_ALLOWED_STATUSES,
//   MICRO_ALLOWED_STATUSES,
//   STERILITY_APE_ALLOWED_STATUSES,
// } from '../utils/dashboardStatuses.js';

type AdminDashboardQuery = {
  form?: string;
  status?: string;
  client?: string;
  report?: string;
  q?: string;

  dateField?: string;
  from?: string;
  to?: string;

  rangeType?: string;
  formFrom?: string;
  formTo?: string;
  reportFrom?: string;
  reportTo?: string;

  page?: string;
  perPage?: string;
  sort?: string;

  pinnedIds?: string;
  discardedCorrectionIds?: string;
};

function toInt(value: any, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseDateStart(value?: string) {
  if (!value) return undefined;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parseDateEnd(value?: string) {
  if (!value) return undefined;
  const d = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function extractSequence(value?: string | number | null): number | null {
  if (value == null) return null;

  const match = String(value)
    .trim()
    .match(/(\d{5,})$/);
  if (!match) return null;

  const digits = match[1];
  if (digits.length < 5) return null;

  const sequence = Number(digits.slice(4));
  return Number.isFinite(sequence) ? sequence : null;
}

function isInRange(value: number | null, fromRaw?: string, toRaw?: string) {
  if (value == null) return false;

  const from =
    fromRaw && fromRaw.trim() !== '' ? Number(fromRaw.trim()) : undefined;

  const to = toRaw && toRaw.trim() !== '' ? Number(toRaw.trim()) : undefined;

  if (from != null && Number.isFinite(from) && value < from) return false;
  if (to != null && Number.isFinite(to) && value > to) return false;

  return true;
}

function parsePinnedIds(value?: string): string[] {
  if (!value) return [];

  return String(value)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function isCorrectionPriorityStatus(status: string) {
  return [
    'CORRECTION_REQUESTED',
    'UNDER_CORRECTION_UPDATE',
    'CHANGE_REQUESTED',
    'UNDER_CHANGE_UPDATE',
  ].includes(String(status));
}

function getFormTypesFromQuery(form?: string): FormType[] {
  switch (form) {
    case 'MICRO':
      return ['MICRO_MIX'];

    case 'MICROWATER':
    case 'MICRO_WATER':
      return ['MICRO_MIX_WATER'];

    case 'STERILITY':
      return ['STERILITY'];

    case 'APE':
      return ['APE'];

    case 'SYS':
    case 'SYSTEM_SUITABILITY':
      return ['SYSTEM_SUITABILITY'];
    case 'ID':
    case 'ID_REPORT':
      return [];

    case 'CHEMISTRY':
    case 'CHEMISTRY_MIX':
      return ['CHEMISTRY_MIX'];

    case 'COA':
      return ['COA'];

    case 'ALL':
    default:
      return [
        'MICRO_MIX',
        'MICRO_MIX_WATER',
        'STERILITY',
        'APE',
        'SYSTEM_SUITABILITY',
        'CHEMISTRY_MIX',
        'COA',
      ];
  }
}

function safeDateField(value?: string) {
  const allowed = [
    'dateSent',
    'dateTested',
    'dateReceived',
    'createdAt',
    'updatedAt',
  ];

  return allowed.includes(String(value)) ? String(value) : 'dateSent';
}

function mapDashboardRow(r: any) {
  return {
    ...r,
    id: r.sourceId,
    dashboardId: r.id,
  };
}

// function getAllowedStatusesForFormTypes(formTypes: FormType[]): string[] {
//   const set = new Set<string>();

//   for (const ft of formTypes) {
//     if (ft === 'MICRO_MIX' || ft === 'MICRO_MIX_WATER') {
//       MICRO_ALLOWED_STATUSES.forEach((s) => set.add(s));
//     }

//     if (ft === 'STERILITY' || ft === 'APE') {
//       STERILITY_APE_ALLOWED_STATUSES.forEach((s) => set.add(s));
//     }

//     if (ft === 'CHEMISTRY_MIX' || ft === 'COA') {
//       CHEMISTRY_ALLOWED_STATUSES.forEach((s) => set.add(s));
//     }
//   }

//   return Array.from(set);
// }

@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboardSync: DashboardReportSyncService,
  ) {}

  async listReports(user: any, query: AdminDashboardQuery) {
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.SYSTEMADMIN) {
      throw new ForbiddenException('Admin only');
    }

    const page = toInt(query.page, 1);
    const perPage = Math.min(toInt(query.perPage, 10), 100);

    const pinnedIds = parsePinnedIds(query.pinnedIds);
    const discardedCorrectionIds = parsePinnedIds(query.discardedCorrectionIds);
    const discardedCorrectionSet = new Set(discardedCorrectionIds);

    const pinOrder = new Map(pinnedIds.map((id, index) => [id, index]));

    const form = query.form || 'ALL';
    const status = query.status || 'ALL';
    const q = String(query.q || '')
      .trim()
      .toLowerCase();
    const client = String(query.client || '').trim();
    const reportSearch = String(query.report || '').trim();

    const dateField = safeDateField(query.dateField);
    const sort: Prisma.SortOrder = query.sort === 'asc' ? 'asc' : 'desc';

    const formTypes = getFormTypesFromQuery(form);
    const includeId = ['ALL', 'ID', 'ID_REPORT'].includes(form);
    if (formTypes.includes('SYSTEM_SUITABILITY')) {
      await repairSystemSuitabilityDashboard(this.prisma);
    }

    const where: Prisma.DashboardReportWhereInput = {
      formType: { in: formTypes },
      OR: [
        { formType: { not: 'SYSTEM_SUITABILITY' } },
        { formType: 'SYSTEM_SUITABILITY', sourceType: SYS_DASHBOARD_SOURCE },
      ],
    };

    // const allowedStatuses = getAllowedStatusesForFormTypes(formTypes);

    // if (status !== 'ALL' && allowedStatuses.includes(status)) {
    //   where.status = status as any;
    // } else {
    //   where.status = {
    //     in: allowedStatuses,
    //   } as any;
    // }

    // ✅ ALL means all statuses.
    // Only filter when a specific status is selected.
    if (status !== 'ALL') {
      where.status = status;
    }

    const and: Prisma.DashboardReportWhereInput[] = [];

    if (q) {
      and.push({
        OR: [
          { searchableText: { contains: q, mode: 'insensitive' } },

          // direct dashboard columns
          { typeOfTest: { contains: q, mode: 'insensitive' } },
          { sampleType: { contains: q, mode: 'insensitive' } },
          { formulaNo: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { lotNo: { contains: q, mode: 'insensitive' } },
          { client: { contains: q, mode: 'insensitive' } },
          { clientCode: { contains: q, mode: 'insensitive' } },
          { formNumber: { contains: q, mode: 'insensitive' } },
          { reportNumber: { contains: q, mode: 'insensitive' } },

          // chemistry fields
          { sampleDescription: { contains: q, mode: 'insensitive' } },
          { lotBatchNo: { contains: q, mode: 'insensitive' } },
          { formulaId: { contains: q, mode: 'insensitive' } },
          { sampleSize: { contains: q, mode: 'insensitive' } },
          { numberOfActives: { contains: q, mode: 'insensitive' } },
          { selectedActivesText: { contains: q, mode: 'insensitive' } },

          // extra searchable fields
          { comments: { contains: q, mode: 'insensitive' } },
          { idNo: { contains: q, mode: 'insensitive' } },
          { testedBy: { contains: q, mode: 'insensitive' } },
          { reviewedBy: { contains: q, mode: 'insensitive' } },
          { status: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    if (client) {
      and.push({
        OR: [
          { client: { contains: client, mode: 'insensitive' } },
          { clientCode: { contains: client, mode: 'insensitive' } },
        ],
      });
    }

    if (reportSearch) {
      and.push({
        OR: [
          { formNumber: { contains: reportSearch, mode: 'insensitive' } },
          { reportNumber: { contains: reportSearch, mode: 'insensitive' } },
          {
            formType: 'SYSTEM_SUITABILITY',
            searchableText: { contains: reportSearch, mode: 'insensitive' },
          },
        ],
      });
    }

    if (query.from || query.to) {
      const range: any = {};

      const gte = parseDateStart(query.from);
      const lte = parseDateEnd(query.to);

      if (gte) range.gte = gte;
      if (lte) range.lte = lte;

      if (Object.keys(range).length) {
        and.push({
          [dateField]: range,
        } as any);
      }
    }

    if (and.length) {
      where.AND = and;
    }

    const rangeType = query.rangeType || 'FORM';
    const hasFormRange = !!query.formFrom || !!query.formTo;
    const hasReportRange = !!query.reportFrom || !!query.reportTo;

    // ID lives outside Report/DashboardReport, so no client or billing projection is created.
    const idWhere: Prisma.IdentificationReportWhereInput = {};
    const idAnd: Prisma.IdentificationReportWhereInput[] = [];
    const contains = (value: string) => ({
      contains: value,
      mode: 'insensitive' as const,
    });
    if (status !== 'ALL') {
      if (Object.values(ReportStatus).includes(status as ReportStatus))
        idAnd.push({ status: status as ReportStatus });
      else idAnd.push({ id: { in: [] } });
    }
    if (q && !['identification', 'id'].some((v) => v.includes(q)))
      idAnd.push({
        OR: [
          ...Object.values(ReportStatus)
            .filter(
              (value) =>
                value.toLowerCase().includes(q) ||
                value.toLowerCase().replace(/_/g, ' ').includes(q),
            )
            .map((value) => ({ status: value })),
          { client: contains(q) },
          { clientCode: contains(q) },
          { description: contains(q) },
          { lotNo: contains(q) },
          { formulaNo: contains(q) },
          { reportNumber: contains(q) },
          { sourceFormNumber: contains(q) },
          { sourceReportNumber: contains(q) },
          { comments: contains(q) },
          { idKit: contains(q) },
          { gramStain: contains(q) },
          { result: contains(q) },
          { confidenceLevel: contains(q) },
          { testReference: contains(q) },
          { idKitLotNo: contains(q) },
          { orderNo: contains(q) },
          { testedBy: contains(q) },
          { reviewedBy: contains(q) },
        ],
      });
    if (client)
      idAnd.push({
        OR: [{ client: contains(client) }, { clientCode: contains(client) }],
      });
    if (reportSearch)
      idAnd.push({
        OR: [
          { reportNumber: contains(reportSearch) },
          { sourceFormNumber: contains(reportSearch) },
          { sourceReportNumber: contains(reportSearch) },
        ],
      });
    const gte = parseDateStart(query.from),
      lte = parseDateEnd(query.to);
    if (gte || lte) {
      if (dateField === 'dateReceived') idAnd.push({ id: { in: [] } });
      else
        idAnd.push({
          [dateField]: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) },
        });
    }
    if (idAnd.length) idWhere.AND = idAnd;
    const idRecords = includeId
      ? await this.prisma.identificationReport.findMany({ where: idWhere })
      : [];
    const idRows = idRecords.map((r) => ({
      id: r.id,
      sourceId: r.id,
      sourceType: 'ID_REPORT',
      formType: 'ID_REPORT',
      formNumber: r.sourceFormNumber,
      reportNumber: r.reportNumber,
      clientCode: r.clientCode,
      client: r.client,
      description: r.description,
      lotNo: r.lotNo,
      formulaNo: r.formulaNo,
      dateSent: r.dateSent,
      dateTested: r.dateTested,
      dateReceived: null,
      dateCompleted: r.dateCompleted,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      comments: r.comments,
      status: r.status,
      version: r.version,
      prefix: 'ID',
      typeOfTest: 'Identification',
      testSopNo: r.testReference,
      sourceLockedAt: r.lockedAt,
      detailStatus: r.status,
      testedBy: r.testedBy,
      reviewedBy: r.reviewedBy,
      sourceCreatedBy: r.createdBy,
      createdBy: r.createdBy,
    }));
    // Same PostgreSQL null ordering, then ID tie-breaker.
    const compare = (a: any, b: any) => {
      const av = a[dateField],
        bv = b[dateField];
      if (av == null && bv != null) return sort === 'asc' ? 1 : -1;
      if (bv == null && av != null) return sort === 'asc' ? -1 : 1;
      const c =
        av == null
          ? 0
          : av instanceof Date
            ? +av - +bv
            : String(av) < String(bv)
              ? -1
              : String(av) > String(bv)
                ? 1
                : 0;
      return (
        (sort === 'asc' ? c : -c) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    };

    // Numeric form/report sequence filters retain their original semantics.
    // These need indexed numeric columns for further optimization.
    if (
      (rangeType === 'FORM' && hasFormRange) ||
      (rangeType === 'REPORT' && hasReportRange)
    ) {
      /*
       * Load all rows matching the active filters first.
       * Priority ordering must happen before pagination.
       */
      const legacyRows = await this.prisma.dashboardReport.findMany({
        where,
        orderBy: [{ [dateField]: sort }, { id: 'asc' }] as any,
      });
      const allRows = [...legacyRows, ...idRows].sort(compare);

      /*
       * Apply optional form/report number range.
       */
      const filteredRows =
        rangeType === 'FORM' && hasFormRange
          ? allRows.filter((r) =>
              isInRange(
                extractSequence(r.formNumber),
                query.formFrom,
                query.formTo,
              ),
            )
          : rangeType === 'REPORT' && hasReportRange
            ? allRows.filter((r) =>
                isInRange(
                  extractSequence(r.reportNumber),
                  query.reportFrom,
                  query.reportTo,
                ),
              )
            : allRows;

      /*
       * Priority:
       * 1. Active correction not dismissed by this user
       * 2. Pinned reports
       * 3. Normal reports
       */
      const correctionRows: typeof filteredRows = [];
      const pinnedRows: typeof filteredRows = [];
      const normalRows: typeof filteredRows = [];

      for (const row of filteredRows) {
        const sourceId = String(row.sourceId);

        const correctionImportant =
          isCorrectionPriorityStatus(String(row.status)) &&
          !discardedCorrectionSet.has(sourceId);

        if (correctionImportant) {
          correctionRows.push(row);
          continue;
        }

        if (pinnedIds.includes(sourceId)) {
          pinnedRows.push(row);
          continue;
        }

        normalRows.push(row);
      }

      /*
       * Preserve the user's explicit pin order.
       */
      pinnedRows.sort((a, b) => {
        const ai = pinOrder.get(String(a.sourceId)) ?? Number.MAX_SAFE_INTEGER;
        const bi = pinOrder.get(String(b.sourceId)) ?? Number.MAX_SAFE_INTEGER;

        return ai - bi;
      });

      const orderedRows = [...correctionRows, ...pinnedRows, ...normalRows];

      /*
       * Pagination last.
       */
      const total = orderedRows.length;
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      const safePage = Math.min(page, totalPages);
      const safeSkip = (safePage - 1) * perPage;

      return {
        rows: orderedRows
          .slice(safeSkip, safeSkip + perPage)
          .map(mapDashboardRow),
        total,
        page: safePage,
        perPage,
        totalPages,
      };
    }

    // Priority tiers must be mutually exclusive and applied BEFORE pagination.
    // A dismissed correction is treated as pinned (if pinned) or normal.
    const correctionStatuses = [
      'CORRECTION_REQUESTED',
      'UNDER_CORRECTION_UPDATE',
      'CHANGE_REQUESTED',
      'UNDER_CHANGE_UPDATE',
    ];
    const isPriorityCorrection: Prisma.DashboardReportWhereInput = {
      AND: [
        { status: { in: correctionStatuses } },
        ...(discardedCorrectionIds.length
          ? [{ sourceId: { notIn: discardedCorrectionIds } }]
          : []),
      ],
    };
    const isNotPriorityCorrection: Prisma.DashboardReportWhereInput = {
      OR: [
        { status: { notIn: correctionStatuses } },
        ...(discardedCorrectionIds.length
          ? [{ sourceId: { in: discardedCorrectionIds } }]
          : []),
      ],
    };
    const correctionWhere: Prisma.DashboardReportWhereInput = {
      AND: [where, isPriorityCorrection],
    };
    const pinnedWhere: Prisma.DashboardReportWhereInput = {
      AND: [where, isNotPriorityCorrection, { sourceId: { in: pinnedIds } }],
    };
    const normalWhere: Prisma.DashboardReportWhereInput = {
      AND: [
        where,
        isNotPriorityCorrection,
        ...(pinnedIds.length ? [{ sourceId: { notIn: pinnedIds } }] : []),
      ],
    };

    const [correctionCount, pinnedRows, normalCount] = await Promise.all([
      this.prisma.dashboardReport.count({ where: correctionWhere }),
      this.prisma.dashboardReport.findMany({ where: pinnedWhere }),
      this.prisma.dashboardReport.count({ where: normalWhere }),
    ]);
    // Merge ID rows into the same mutually exclusive priority tiers before paging.
    const idCorrections = idRows.filter(
      (r) =>
        isCorrectionPriorityStatus(r.status) &&
        !discardedCorrectionSet.has(r.sourceId),
    );
    const idCorrectionSet = new Set(idCorrections.map((r) => r.sourceId));
    const idPins = idRows.filter(
      (r) => !idCorrectionSet.has(r.sourceId) && pinOrder.has(r.sourceId),
    );
    const idNormal = idRows.filter(
      (r) => !idCorrectionSet.has(r.sourceId) && !pinOrder.has(r.sourceId),
    );
    const combinedPins = [...pinnedRows, ...idPins].sort(
      (a, b) =>
        (pinOrder.get(a.sourceId) ?? Number.MAX_SAFE_INTEGER) -
        (pinOrder.get(b.sourceId) ?? Number.MAX_SAFE_INTEGER),
    );
    const combinedCorrectionCount = correctionCount + idCorrections.length;
    const combinedNormalCount = normalCount + idNormal.length;
    const total =
      combinedCorrectionCount + combinedPins.length + combinedNormalCount;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * perPage;
    const pageEnd = offset + perPage;
    const orderBy = [
      { [dateField]: sort },
      { id: 'asc' },
    ] as Prisma.DashboardReportOrderByWithRelationInput[];
    const rows: Array<(typeof combinedPins)[number]> = [];
    // Only fetch the legacy prefix needed to merge this page when ID rows exist.
    // For legacy-only tiers preserve efficient database skip/take.
    const readTier = async (
      tierWhere: Prisma.DashboardReportWhereInput,
      extra: typeof idRows,
      legacyCount: number,
      tierOffset: number,
      tierCount: number,
    ) => {
      const from = Math.max(0, offset - tierOffset);
      const to = Math.min(tierCount, pageEnd - tierOffset);
      if (from >= to) return [];
      if (!extra.length)
        return this.prisma.dashboardReport.findMany({
          where: tierWhere,
          orderBy,
          skip: from,
          take: to - from,
        });
      const legacy = legacyCount
        ? await this.prisma.dashboardReport.findMany({
            where: tierWhere,
            orderBy,
            take: Math.min(to, legacyCount),
          })
        : [];
      return [...legacy, ...extra].sort(compare).slice(from, to);
    };
    rows.push(
      ...(await readTier(
        correctionWhere,
        idCorrections,
        correctionCount,
        0,
        combinedCorrectionCount,
      )),
    );
    const pinFrom = Math.max(0, offset - combinedCorrectionCount);
    const pinTo = Math.min(
      combinedPins.length,
      pageEnd - combinedCorrectionCount,
    );
    if (pinFrom < pinTo) rows.push(...combinedPins.slice(pinFrom, pinTo));
    rows.push(
      ...(await readTier(
        normalWhere,
        idNormal,
        normalCount,
        combinedCorrectionCount + combinedPins.length,
        combinedNormalCount,
      )),
    );
    return {
      rows: rows.map(mapDashboardRow),
      total,
      page: safePage,
      perPage,
      totalPages,
    };
  }

  async rebuildDashboardReports(user: any) {
    if (user.role !== UserRole.SYSTEMADMIN) {
      throw new ForbiddenException('System admin only');
    }

    return this.dashboardSync.rebuildAll();
  }
}
