import { ForbiddenException, Injectable } from '@nestjs/common';
import { FormType, Prisma, ReportStatus, UserRole } from '@prisma/client';
import { PrismaService } from 'prisma/prisma.service';
import {
  repairSystemSuitabilityDashboard,
  SYS_DASHBOARD_SOURCE,
} from 'src/dashboards/dashboard-report-sync.service';
// import {
//   MICRO_ALLOWED_STATUSES,
//   STERILITY_APE_ALLOWED_STATUSES,
// } from '../utils/dashboardStatuses';

type MicroDashboardQuery = {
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
  sortBy?: string;
  sortDir?: string;

  pinnedIds?: string;
  discardedCorrectionIds?: string;
};

// function getAllowedStatusesFromQuery(form?: string): string[] {
//   switch (form) {
//     case 'MICRO':
//     case 'MICRO_WATER':
//     case 'MICROWATER':
//       return MICRO_ALLOWED_STATUSES;

//     case 'STERILITY':
//     case 'APE':
//       return STERILITY_APE_ALLOWED_STATUSES;

//     case 'ALL':
//     default:
//       return [
//         ...new Set([
//           ...MICRO_ALLOWED_STATUSES,
//           ...STERILITY_APE_ALLOWED_STATUSES,
//         ]),
//       ];
//   }
// }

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

function safeDateField(value?: string) {
  const allowed = ['dateSent', 'dateTested', 'createdAt', 'updatedAt'];

  return allowed.includes(String(value)) ? String(value) : 'dateSent';
}

function getFormTypesFromQuery(form?: string): FormType[] {
  switch (form) {
    case 'MICRO':
      return ['MICRO_MIX'];

    case 'MICRO_WATER':
    case 'MICROWATER':
      return ['MICRO_MIX_WATER'];

    case 'ENVIRONMENTAL':
      return ['ENVIRONMENTAL'];
    case 'STERILITY':
      return ['STERILITY'];

    case 'APE':
      return ['APE'];

    case 'ID':
    case 'ID_REPORT':
      return [];
    case 'SYS':
    case 'SYSTEM_SUITABILITY':
      return ['SYSTEM_SUITABILITY'];

    case 'ALL':
    default:
      return [
        'MICRO_MIX',
        'MICRO_MIX_WATER',
        'STERILITY',
        'ENVIRONMENTAL',
        'APE',
        'SYSTEM_SUITABILITY',
      ];
  }
}

function mapDashboardRow(r: any) {
  return {
    ...r,
    id: r.sourceId,
    dashboardId: r.id,
  };
}

@Injectable()
export class MicroDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async listReports(user: any, query: MicroDashboardQuery) {
    if (
      user.role !== UserRole.MICRO &&
      user.role !== UserRole.ADMIN &&
      user.role !== UserRole.SYSTEMADMIN
    ) {
      throw new ForbiddenException('Micro only');
    }

    const page = toInt(query.page, 1);
    const perPage = Math.min(toInt(query.perPage, 10), 100);

    const pinnedIds = parsePinnedIds(query.pinnedIds);
    const discardedCorrectionIds = parsePinnedIds(query.discardedCorrectionIds);
    const discardedCorrectionSet = new Set(discardedCorrectionIds);

    const pinOrder = new Map(pinnedIds.map((id, index) => [id, index]));

    const status = query.status || 'ALL';
    const q = String(query.q || '')
      .trim()
      .toLowerCase();
    const client = String(query.client || '').trim();
    const reportSearch = String(query.report || '').trim();

    const includeId =
      !query.form || ['ALL', 'ID', 'ID_REPORT'].includes(query.form);
    const formTypes = getFormTypesFromQuery(query.form);
    if (formTypes.includes('SYSTEM_SUITABILITY')) {
      await repairSystemSuitabilityDashboard(this.prisma);
    }

    const dateField = safeDateField(query.dateField || query.sortBy);
    const sort: Prisma.SortOrder = query.sortDir === 'asc' ? 'asc' : 'desc';

    const where: Prisma.DashboardReportWhereInput = {
      formType: { in: formTypes },
      OR: [
        { formType: { not: 'SYSTEM_SUITABILITY' }, sourceType: 'MICRO_REPORT' },
        { formType: 'SYSTEM_SUITABILITY', sourceType: SYS_DASHBOARD_SOURCE },
      ],
    };

    // const allowedStatuses = getAllowedStatusesFromQuery(query.form);

    // if (status !== 'ALL') {
    //   where.status = status;
    // } else {
    //   where.status = {
    //     in: allowedStatuses,
    //   };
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

    // Numeric sequence ranges require suffix extraction; preserve the original
    // complete in-memory filtering for those requests only.
    const needsNumberRange =
      (rangeType === 'FORM' && hasFormRange) ||
      (rangeType === 'REPORT' && hasReportRange);

    const sortField =
      query.sortBy === 'reportNumber' ? 'reportNumber' : dateField;
    const orderBy = [{ [sortField]: sort }, { id: 'asc' }] as any;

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
    if (gte || lte)
      idAnd.push({
        [dateField]: { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) },
      });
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
      testedBy: null,
      reviewedBy: null,
    }));
    // Same PostgreSQL null ordering, then ID tie-breaker.
    const compare = (a: any, b: any) => {
      const av = a[sortField],
        bv = b[sortField];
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
    if (needsNumberRange) {
      const legacyRows = await this.prisma.dashboardReport.findMany({
        where,
        orderBy,
      });
      const allRows = idRows.length
        ? [...legacyRows, ...idRows].sort(compare)
        : legacyRows;
      const filteredRows =
        rangeType === 'FORM'
          ? allRows.filter((r) =>
              isInRange(
                extractSequence(r.formNumber),
                query.formFrom,
                query.formTo,
              ),
            )
          : allRows.filter((r) =>
              isInRange(
                extractSequence(r.reportNumber),
                query.reportFrom,
                query.reportTo,
              ),
            );
      const correctionRows: typeof filteredRows = [];
      const pinnedRows: typeof filteredRows = [];
      const normalRows: typeof filteredRows = [];
      for (const row of filteredRows) {
        const id = String(row.sourceId);
        if (
          isCorrectionPriorityStatus(String(row.status)) &&
          !discardedCorrectionSet.has(id)
        ) {
          correctionRows.push(row);
        } else if (pinOrder.has(id)) {
          pinnedRows.push(row);
        } else {
          normalRows.push(row);
        }
      }
      pinnedRows.sort(
        (a, b) =>
          (pinOrder.get(String(a.sourceId)) ?? Number.MAX_SAFE_INTEGER) -
          (pinOrder.get(String(b.sourceId)) ?? Number.MAX_SAFE_INTEGER),
      );
      const orderedRows = [...correctionRows, ...pinnedRows, ...normalRows];
      const total = orderedRows.length;
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      const safePage = Math.min(page, totalPages);
      return {
        rows: orderedRows
          .slice((safePage - 1) * perPage, safePage * perPage)
          .map(mapDashboardRow),
        total,
        page: safePage,
        perPage,
        totalPages,
      };
    }

    const correctionStatuses = [
      'CORRECTION_REQUESTED',
      'UNDER_CORRECTION_UPDATE',
      'CHANGE_REQUESTED',
      'UNDER_CHANGE_UPDATE',
    ];

    const priorityWhere: Prisma.DashboardReportWhereInput = {
      status: { in: correctionStatuses },
      ...(discardedCorrectionIds.length
        ? { sourceId: { notIn: discardedCorrectionIds } }
        : {}),
    };

    // Matches reports that are *not* in the active correction priority group.
    const nonPriorityWhere: Prisma.DashboardReportWhereInput =
      discardedCorrectionIds.length
        ? {
            OR: [
              { status: { notIn: correctionStatuses } },
              { sourceId: { in: discardedCorrectionIds } },
            ],
          }
        : { status: { notIn: correctionStatuses } };

    const correctionWhere: Prisma.DashboardReportWhereInput = {
      AND: [where, priorityWhere],
    };
    const pinnedWhere: Prisma.DashboardReportWhereInput = {
      AND: [where, nonPriorityWhere, { sourceId: { in: pinnedIds } }],
    };
    const normalWhere: Prisma.DashboardReportWhereInput = {
      AND: [
        where,
        nonPriorityWhere,
        ...(pinnedIds.length
          ? [
              {
                sourceId: { notIn: pinnedIds },
              } as Prisma.DashboardReportWhereInput,
            ]
          : []),
      ],
    };

    // Query only row counts and pinned rows; never load the whole dashboard.
    // Keep the pinned query unconditional so TypeScript doesn't infer never[].
    const [correctionCount, pinnedRows, normalCount] = await Promise.all([
      this.prisma.dashboardReport.count({ where: correctionWhere }),
      this.prisma.dashboardReport.findMany({ where: pinnedWhere }),
      this.prisma.dashboardReport.count({ where: normalWhere }),
    ]);

    const combinedPinned = [
      ...pinnedRows,
      ...idRows.filter((r) => pinOrder.has(r.sourceId)),
    ];
    const idNormal = idRows.filter((r) => !pinOrder.has(r.sourceId));
    combinedPinned.sort(
      (a, b) =>
        (pinOrder.get(String(a.sourceId)) ?? Number.MAX_SAFE_INTEGER) -
        (pinOrder.get(String(b.sourceId)) ?? Number.MAX_SAFE_INTEGER),
    );

    const pinnedCount = combinedPinned.length;
    const combinedNormalCount = normalCount + idNormal.length;
    const total = correctionCount + pinnedCount + combinedNormalCount;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const safePage = Math.min(page, totalPages);
    const safeSkip = (safePage - 1) * perPage;
    const pageEnd = safeSkip + perPage;
    const rows: (typeof combinedPinned)[number][] = [];

    // Tier 1: corrections sorted by date.
    const correctionStart = Math.max(0, safeSkip);
    const correctionEnd = Math.min(correctionCount, pageEnd);
    if (correctionStart < correctionEnd) {
      const matching = await this.prisma.dashboardReport.findMany({
        where: correctionWhere,
        orderBy,
        skip: correctionStart,
        take: correctionEnd - correctionStart,
      });
      rows.push(...matching);
    }

    // Tier 2: pinned reports in the user's explicitly stored pin order.
    const pinStart = Math.max(0, safeSkip - correctionCount);
    const pinEnd = Math.min(pinnedCount, pageEnd - correctionCount);
    if (pinStart < pinEnd) {
      rows.push(...combinedPinned.slice(pinStart, pinEnd));
    }

    // Tier 3: normal reports, paginated directly by PostgreSQL.
    const normalStart = Math.max(0, safeSkip - correctionCount - pinnedCount);
    const normalEnd = Math.min(
      combinedNormalCount,
      pageEnd - correctionCount - pinnedCount,
    );
    if (normalStart < normalEnd) {
      const matching = await this.prisma.dashboardReport.findMany({
        where: normalWhere,
        orderBy,
        skip: idNormal.length ? 0 : normalStart,
        take: idNormal.length ? normalEnd : normalEnd - normalStart,
      });
      rows.push(
        ...(idNormal.length
          ? [...matching, ...idNormal]
              .sort(compare)
              .slice(normalStart, normalEnd)
          : matching),
      );
    }

    return {
      rows: rows.map(mapDashboardRow),
      total,
      page: safePage,
      perPage,
      totalPages,
    };
  }
}
