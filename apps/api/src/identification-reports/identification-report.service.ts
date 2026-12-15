import { StorageService } from '../storage/storage.service';
import {
  validateAttachmentSignature,
  validateAttachmentSize,
  validateAttachmentType,
} from '../attachments/attachment-upload.policy';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  FormType,
  Prisma,
  ReportStatus,
  ReportType,
  UserRole,
  IdentificationReport,
} from '@prisma/client';
import { PrismaService } from 'prisma/prisma.service';

type Actor = { userId: string; role: UserRole };
const TESTERS: readonly UserRole[] = [
  UserRole.MICRO,
  UserRole.MC,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const REVIEWERS: readonly UserRole[] = [
  UserRole.QA,
  UserRole.ADMIN,
  UserRole.SYSTEMADMIN,
];
const SOURCE_DETAIL = {
  select: {
    client: true,
    description: true,
    lotNo: true,
    formulaNo: true,
    dateSent: true,
  },
} as const;
const WATER_DETAIL = {
  select: { client: true, description: true, lotNo: true, dateSent: true },
} as const;
const SOURCE_INCLUDE = {
  microMix: SOURCE_DETAIL,
  microMixWater: WATER_DETAIL,
  sterility: SOURCE_DETAIL,
  ape: SOURCE_DETAIL,
  apeValidationReport: SOURCE_DETAIL,
  apeReport: SOURCE_DETAIL,
} satisfies Prisma.ReportInclude;
const ELIGIBLE: Prisma.ReportWhereInput = {
  formType: {
    in: [
      FormType.MICRO_MIX,
      FormType.MICRO_MIX_WATER,
      FormType.STERILITY,
      FormType.APE,
    ],
  },
  status: {
    notIn: [
      ReportStatus.DRAFT,
      ReportStatus.UNDER_DRAFT_REVIEW,
      ReportStatus.VOID,
    ],
  },
  OR: [
    {
      reportType: null,
      formType: FormType.MICRO_MIX,
      microMix: { isNot: null },
    },
    {
      reportType: null,
      formType: FormType.MICRO_MIX_WATER,
      microMixWater: { isNot: null },
    },
    {
      reportType: null,
      formType: FormType.STERILITY,
      sterility: { isNot: null },
    },
    { reportType: null, formType: FormType.APE, ape: { isNot: null } },
    {
      reportType: ReportType.APE_VALIDATION_REPORT,
      formType: FormType.APE,
      apeValidationReport: { isNot: null },
    },
    {
      reportType: ReportType.APE_REPORT,
      formType: FormType.APE,
      apeReport: { isNot: null },
    },
  ],
};
type Source = Prisma.ReportGetPayload<{ include: typeof SOURCE_INCLUDE }>;
function sourceDto(r: Source) {
  const d =
    r.reportType === ReportType.APE_VALIDATION_REPORT
      ? r.apeValidationReport
      : r.reportType === ReportType.APE_REPORT
        ? r.apeReport
        : r.formType === FormType.MICRO_MIX
          ? r.microMix
          : r.formType === FormType.MICRO_MIX_WATER
            ? r.microMixWater
            : r.formType === FormType.STERILITY
              ? r.sterility
              : r.ape;
  if (!d) throw new NotFoundException('Source report details are missing');
  return {
    id: r.id,
    formType: r.formType,
    reportType: r.reportType,
    formNumber: r.formNumber,
    reportNumber: r.reportNumber,
    clientCode: r.clientCode,
    ...d,
    formulaNo:
      'formulaNo' in d && typeof d.formulaNo === 'string' ? d.formulaNo : null,
  };
}
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new BadRequestException('Expected an object');
  return v as Record<string, unknown>;
}
function str(v: unknown, field: string, max = 250) {
  if (typeof v !== 'string' || v.length > max)
    throw new BadRequestException(`Invalid ${field}`);
  return v.trim();
}
function idValue(v: unknown) {
  const s = str(v, 'ID', 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) throw new BadRequestException('Invalid ID');
  return s;
}
function date(v: unknown, key: string) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))
    throw new BadRequestException(`Invalid ${key}`);
  const d = new Date(`${v}T00:00:00.000Z`);
  if (!Number.isFinite(+d) || d.toISOString().slice(0, 10) !== v)
    throw new BadRequestException(`Invalid ${key}`);
  return d;
}
function versionOf(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1)
    throw new BadRequestException('Invalid expectedVersion');
  return v;
}
const TEXT_FIELDS = [
  'testReference',
  'idKitLotNo',
  'orderNo',
  'idKit',
  'gramStain',
  'result',
  'confidenceLevel',
  'comments',
] as const;
function fields(b: Record<string, unknown>) {
  const t = Object.fromEntries(
    TEXT_FIELDS.map((k) => [
      k,
      str(b[k], k, k === 'comments' ? 4000 : k === 'result' ? 1000 : 250),
    ]),
  ) as Record<(typeof TEXT_FIELDS)[number], string>;
  const dateTested = date(b.dateTested, 'dateTested');
  const dateCompleted = date(b.dateCompleted, 'dateCompleted');
  const idKitExpiryDate = date(b.idKitExpiryDate, 'idKitExpiryDate');
  if (dateTested && dateCompleted && dateCompleted < dateTested)
    throw new BadRequestException('Completion cannot precede testing');
  return { ...t, dateTested, dateCompleted, idKitExpiryDate };
}
function paging(q: unknown, page: unknown) {
  const search = typeof q === 'string' ? q.trim().slice(0, 150) : '';
  const n = Number(page ?? 1);
  const p = Number.isSafeInteger(n) && n > 0 ? Math.min(n, 10000) : 1;
  return { search, skip: (p - 1) * 25, take: 26 };
}
function publicDto(r: IdentificationReport) {
  const { requestId: _requestId, ...rest } = r;
  return rest;
}
function json(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
}

@Injectable()
export class IdentificationReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}
  private async auth(
    actor: Actor,
    allowed: readonly UserRole[] = [...TESTERS, ...REVIEWERS],
    db: Prisma.TransactionClient = this.prisma,
  ) {
    if (!actor?.userId || !actor.role)
      throw new UnauthorizedException('Authentication required');
    if (!allowed.includes(actor.role))
      throw new ForbiddenException('Laboratory access required');
    const user = await db.user.findUnique({
      where: { id: actor.userId },
      select: {
        active: true,
        role: true,
        name: true,
        userId: true,
        email: true,
      },
    });
    if (!user?.active || user.role !== actor.role)
      throw new ForbiddenException('Active role does not match user');
    return user;
  }
  private async audit(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ip: string | undefined,
    action: string,
    before: IdentificationReport | null,
    after: IdentificationReport,
    reason: string,
  ) {
    await tx.auditTrail.create({
      data: {
        action,
        details: reason,
        entity: 'IdentificationReport',
        entityId: after.id,
        userId: actor.userId,
        role: actor.role,
        ipAddress: ip,
        clientCode: null,
        reportNumber: after.reportNumber,
        changes: json({ before, after }),
      },
    });
  }
  async sources(actor: Actor, q: unknown, page: unknown) {
    await this.auth(actor, TESTERS);
    const { search, skip, take } = paging(q, page);
    const s = { contains: search, mode: 'insensitive' as const };
    const d = {
      OR: [{ client: s }, { description: s }, { lotNo: s }, { formulaNo: s }],
    };
    const where: Prisma.ReportWhereInput = search
      ? {
          OR: [
            { formNumber: s },
            { reportNumber: s },
            { clientCode: s },
            { microMix: { is: d } },
            {
              microMixWater: {
                is: { OR: [{ client: s }, { description: s }, { lotNo: s }] },
              },
            },
            { sterility: { is: d } },
            { ape: { is: d } },
            { apeValidationReport: { is: d } },
            { apeReport: { is: d } },
          ],
        }
      : {};
    const rows = await this.prisma.report.findMany({
      where: { AND: [ELIGIBLE, where] },
      include: SOURCE_INCLUDE,
      skip,
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.slice(0, 25).map(sourceDto),
      hasMore: rows.length > 25,
    };
  }
  async list(actor: Actor, q: unknown, page: unknown) {
    await this.auth(actor);
    const { search, skip, take } = paging(q, page);
    const s = { contains: search, mode: 'insensitive' as const };
    const rows = await this.prisma.identificationReport.findMany({
      where: search
        ? {
            OR: [
              { reportNumber: s },
              { sourceReportNumber: s },
              { sourceFormNumber: s },
              { client: s },
              { description: s },
              { lotNo: s },
              { formulaNo: s },
            ],
          }
        : {},
      skip,
      take,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return {
      items: rows.slice(0, 25).map(publicDto),
      hasMore: rows.length > 25,
    };
  }
  async get(actor: Actor, id: string) {
    await this.auth(actor);
    const r = await this.prisma.identificationReport.findUnique({
      where: { id: idValue(id) },
    });
    if (!r) throw new NotFoundException('ID report not found');
    return publicDto(r);
  }
  async create(actor: Actor, body: unknown, ip?: string) {
    await this.auth(actor, TESTERS);
    const b = obj(body);
    const sourceReportId = idValue(b.sourceReportId);
    const requestId = idValue(b.requestId);
    return this.prisma.$transaction(async (tx) => {
      await this.auth(actor, TESTERS, tx);
      await tx.$queryRaw`SELECT "id" FROM "Report" WHERE "id" = ${sourceReportId} FOR UPDATE`;
      const replay = await tx.identificationReport.findUnique({
        where: { requestId },
      });
      if (replay) {
        if (
          replay.sourceReportId !== sourceReportId ||
          replay.createdBy !== actor.userId
        )
          throw new ConflictException('Request ID already used');
        return publicDto(replay);
      }
      const source = await tx.report.findFirst({
        where: { AND: [ELIGIBLE, { id: sourceReportId }] },
        include: SOURCE_INCLUDE,
      });
      if (!source) throw new NotFoundException('Eligible source not found');
      const d = sourceDto(source);
      const year = Number(
        new Intl.DateTimeFormat('en-US', {
          year: 'numeric',
          timeZone: 'America/New_York',
        }).format(new Date()),
      );
      const [seq] = await tx.$queryRaw<
        { lastNumber: number }[]
      >`INSERT INTO "IdentificationReportSequence" ("year","lastNumber") VALUES (${year},1) ON CONFLICT ("year") DO UPDATE SET "lastNumber"="IdentificationReportSequence"."lastNumber"+1 RETURNING "lastNumber"`;
      if (!seq || seq.lastNumber > 9999)
        throw new ConflictException('ID yearly sequence exhausted');
      const reportNumber = `ID-${year}${String(seq.lastNumber).padStart(4, '0')}`;
      const r = await tx.identificationReport.create({
        data: {
          reportNumber,
          requestId,
          sourceReportId,
          sourceFormNumber: d.formNumber,
          sourceReportNumber: d.reportNumber,
          clientCode: d.clientCode,
          client: d.client,
          description: d.description,
          lotNo: d.lotNo,
          formulaNo: d.formulaNo,
          dateSent: d.dateSent,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
      await this.audit(
        tx,
        actor,
        ip,
        'IDENTIFICATION_CREATED',
        null,
        r,
        'Created from selected source report',
      );
      return publicDto(r);
    });
  }
  async update(actor: Actor, id: string, body: unknown, ip?: string) {
    await this.auth(actor, TESTERS);
    id = idValue(id);
    const b = obj(body);
    const version = versionOf(b.expectedVersion);
    const data = fields(b);
    const reason = str(b.reason, 'reason', 500);
    if (!reason) throw new BadRequestException('Change reason required');
    return this.prisma.$transaction(async (tx) => {
      await this.auth(actor, TESTERS, tx);
      const before = await tx.identificationReport.findUnique({
        where: { id },
      });
      if (!before) throw new NotFoundException('ID report not found');
      const changed = await tx.identificationReport.updateMany({
        where: {
          id,
          version,
          status: ReportStatus.UNDER_TESTING_REVIEW,
          lockedAt: null,
        },
        data: { ...data, version: { increment: 1 }, updatedBy: actor.userId },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'Report changed or locked. Reload before editing',
        );
      const after = await tx.identificationReport.findUniqueOrThrow({
        where: { id },
      });
      await this.audit(
        tx,
        actor,
        ip,
        'IDENTIFICATION_UPDATED',
        before,
        after,
        reason,
      );
      return publicDto(after);
    });
  }

  async attachments(actor: Actor, id: string) {
    await this.get(actor, id);
    return this.prisma.identificationAttachment.findMany({
      where: { reportId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        filename: true,
        reportVersion: true,
        createdAt: true,
      },
    });
  }
  async attachmentFile(actor: Actor, id: string, attId: string) {
    await this.get(actor, id);
    const a = await this.prisma.identificationAttachment.findFirst({
      where: { id: idValue(attId), reportId: id },
    });
    if (!a) throw new NotFoundException('Attachment not found');
    await this.storage.stat(a.storageKey);
    const stream = await this.storage.createReadStream(a.storageKey);
    const ext = path.extname(a.filename).toLowerCase();
    return {
      stream,
      filename: a.filename,
      mime:
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.png'
            ? 'image/png'
            : 'image/jpeg',
    };
  }
  async upload(
    actor: Actor,
    id: string,
    file: Express.Multer.File,
    expectedVersion: unknown,
    ip?: string,
  ) {
    await this.auth(actor, TESTERS);
    id = idValue(id);
    const version = versionOf(Number(expectedVersion));
    const initial = await this.prisma.identificationReport.findUnique({
      where: { id },
    });
    if (
      !initial ||
      initial.version !== version ||
      initial.lockedAt ||
      initial.status !== ReportStatus.UNDER_TESTING_REVIEW
    )
      throw new ConflictException('Report changed or unavailable; reload');
    if (!file?.buffer) throw new BadRequestException('File required');
    validateAttachmentType(file);
    validateAttachmentSize(file);
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'omega-id-'));
    const local = path.join(dir, 'upload');
    let storageKey: string | undefined;
    let committed = false;
    try {
      await fs.writeFile(local, file.buffer);
      await validateAttachmentSignature(local, file.originalname);
      const checksum = createHash('sha256').update(file.buffer).digest('hex');
      storageKey = await this.storage.put({
        filePath: local,
        filename: file.originalname,
        subdir: `identification-reports/${id}`,
      });
      const a = await this.prisma.$transaction(async (tx) => {
        await this.auth(actor, TESTERS, tx);
        await tx.$queryRaw`SELECT "id" FROM "IdentificationReport" WHERE "id" = ${id} FOR UPDATE`;
        const r = await tx.identificationReport.findUnique({ where: { id } });
        if (
          !r ||
          r.version !== version ||
          r.lockedAt ||
          r.status !== ReportStatus.UNDER_TESTING_REVIEW
        )
          throw new ConflictException('Report changed or unavailable; reload');
        const a = await tx.identificationAttachment.create({
          data: {
            reportId: id,
            reportVersion: version,
            filename: file.originalname,
            storageKey: storageKey!,
            checksum,
            createdBy: actor.userId,
          },
        });
        await tx.auditTrail.create({
          data: {
            action: 'IDENTIFICATION_ATTACHMENT_UPLOADED',
            entity: 'IdentificationReport',
            entityId: id,
            details:
              'Physical signed copy or supporting evidence uploaded (not verified)',
            userId: actor.userId,
            role: actor.role,
            ipAddress: ip,
            reportNumber: r.reportNumber,
            changes: {
              attachmentId: a.id,
              filename: a.filename,
              checksum,
              reportVersion: version,
            },
          },
        });
        return {
          id: a.id,
          filename: a.filename,
          reportVersion: a.reportVersion,
          createdAt: a.createdAt,
        };
      });
      committed = true;
      return a;
    } catch (e: any) {
      if (e?.code === 'P2002')
        throw new ConflictException(
          'Duplicate attachment for this report version',
        );
      throw e;
    } finally {
      if (storageKey && !committed)
        await this.storage.delete(storageKey).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
