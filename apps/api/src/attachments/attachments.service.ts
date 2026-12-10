// attachments.service.ts
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { Express } from 'express';
import { randomUUID } from 'crypto';
import { FormType, ReportType, UserRole } from '@prisma/client';
import { getRequestContext } from 'src/common/request-context';
import {
  validateAttachmentSignature,
  validateAttachmentSize,
  validateAttachmentType,
} from './attachment-upload.policy';

type CreateInput = {
  reportId: string;
  file: Express.Multer.File;
  kind: 'SIGNED_FORM' | 'RAW_SCAN' | 'OTHER';
  source: string;
  pages?: number;
  providedChecksum?: string;
  createdBy?: string;
  meta?: Record<string, any>;
};

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private readonly ROOT = path.resolve(process.env.FILES_DIR ?? 'dev_uploads');

  // SYS records use dedicated, authenticated report routes. Do not expose them
  // through legacy report/attachment routes (including the scan hotfolder).
  private assertLegacyAttachmentReport(report: {
    formType: FormType;
    reportType: ReportType | null;
  }) {
    if (
      report.formType === FormType.SYSTEM_SUITABILITY ||
      report.reportType === ReportType.SYSTEM_SUITABILITY_REPORT
    ) {
      throw new NotFoundException('Attachment not found on this route');
    }
  }

  private async authorizeSystemSuitabilityRead(actor: {
    userId: string;
    role: UserRole;
  }) {
    const allowed: readonly UserRole[] = [
      UserRole.SYSTEMADMIN,
      UserRole.ADMIN,
      UserRole.MICRO,
      UserRole.MC,
      UserRole.QA,
    ];
    if (!actor?.userId)
      throw new UnauthorizedException('Authentication required');
    if (!allowed.includes(actor.role))
      throw new ForbiddenException('Access denied');
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: { active: true, role: true },
    });
    if (!user?.active)
      throw new UnauthorizedException('Inactive or unknown actor');
    if (user.role !== actor.role)
      throw new ForbiddenException('Actor role mismatch');
  }

  private async sha256FromPath(p: string): Promise<string> {
    const buf = await fs.readFile(p);
    return crypto.createHash('sha256').update(buf).digest('hex');
  }
  private sha256FromBuffer(buf: Buffer): string {
    return crypto.createHash('sha256').update(buf).digest('hex');
  }

  /** Ensure we have a real filesystem path; if Multer gave a buffer, persist it under ROOT/__tmp__ */
  private async ensureFilePath(
    file: Express.Multer.File,
  ): Promise<{ path: string; isTemp: boolean }> {
    const anyFile = file as any;
    if (anyFile.path) {
      return { path: anyFile.path as string, isTemp: false };
    }
    if (file.buffer) {
      const tmpDir = path.join(this.ROOT, '__tmp__');
      await fs.mkdir(tmpDir, { recursive: true });
      const ext = path.extname(file.originalname) || '.bin';
      const base = path
        .basename(file.originalname, ext)
        .replace(/[^\w.\-]/g, '_');
      const tmpPath = path.join(
        tmpDir,
        `${Date.now()}_${randomUUID()}_${base}${ext}`,
      );
      await fs.writeFile(tmpPath, file.buffer);
      return { path: tmpPath, isTemp: true };
    }
    throw new Error('Uploaded file has neither path nor buffer');
  }

  async create(input: CreateInput) {
    validateAttachmentType(input.file);
    validateAttachmentSize(input.file);

    const report = await this.prisma.report.findUnique({
      where: {
        id: input.reportId,
      },
      select: {
        id: true,
        formType: true,
        reportType: true,
      },
    });

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    this.assertLegacyAttachmentReport(report);

    const { path: filePath, isTemp } = await this.ensureFilePath(input.file);

    try {
      await validateAttachmentSignature(filePath, input.file.originalname);

      const checksum =
        input.providedChecksum ?? (await this.sha256FromPath(filePath));

      const duplicate = await this.prisma.attachment.findFirst({
        where: {
          reportId: input.reportId,
          checksum,
        },

        select: {
          id: true,
        },
      });

      if (duplicate) {
        throw new ConflictException('Duplicate attachment already exists.');
      }

      const storageKey = await this.storage.put({
        filePath,

        filename: input.file.originalname,

        subdir: `reports/${input.reportId}`,
      });

      try {
        const attachment = await this.prisma.attachment.create({
          data: {
            reportId: input.reportId,

            kind: input.kind,

            filename: input.file.originalname,

            storageKey,

            checksum,

            source: input.source,

            pages: input.pages,

            createdBy: input.createdBy ?? null,

            meta: input.meta ?? {},
          },
        });

        try {
          await this.logAttachmentAudit({
            action: 'ATTACHMENT_UPLOADED',

            reportId: input.reportId,

            attachmentId: attachment.id,

            filename: input.file.originalname,

            checksum,

            createdBy: input.createdBy ?? null,
          });
        } catch (e) {
          console.error('Attachment audit failed', e);
        }

        return {
          ok: true,
          id: attachment.id,
        };
      } catch (e: any) {
        if (e.code === 'P2002') {
          throw new ConflictException('Duplicate attachment already exists.');
        }

        throw e;
      }
    } finally {
      if (isTemp) {
        await fs.unlink(filePath).catch(() => {});
      }
    }
  }

  //   async create(input: CreateInput) {
  //     const report = await this.prisma.report.findUnique({
  //       where: { id: input.reportId },
  //       select: { id: true },
  //     });
  //     if (!report) throw new NotFoundException('Report not found');

  //     // 👇 tolerate memory or disk
  //     const { path: filePath, isTemp } = await this.ensureFilePath(input.file);

  //     const checksum =
  //       input.providedChecksum ?? (await this.sha256FromPath(filePath));

  //       const duplicate = await this.prisma.attachment.findFirst({
  //   where: {
  //     reportId: input.reportId,
  //     checksum,
  //   },
  //   select: { id: true },
  // });

  // if (duplicate) {
  //   if (isTemp) await fs.unlink(filePath).catch(() => {});
  //   throw new ConflictException('Duplicate attachment already exists.');
  // }

  //     const storageKey = await this.storage.put({
  //       filePath,
  //       filename: input.file.originalname,
  //       subdir: `reports/${input.reportId}`,
  //     });

  //     // If storage.put() copied (not renamed), we can delete any temp file
  //     // (If it renamed, the original path no longer exists; unlink will just fail silently.)
  //     if (isTemp) await fs.unlink(filePath).catch(() => {});

  //     try {
  //       const attachment = await this.prisma.attachment.create({
  //         data: {
  //           reportId: input.reportId,
  //           kind: input.kind,
  //           filename: input.file.originalname,
  //           storageKey,
  //           checksum,
  //           source: input.source,
  //           pages: input.pages,
  //           createdBy: input.createdBy ?? null,
  //           meta: input.meta ?? {},
  //         },
  //       });
  //       try {
  //         await this.logAttachmentAudit({
  //           action: 'ATTACHMENT_UPLOADED',
  //           reportId: input.reportId,
  //           attachmentId: attachment.id,
  //           filename: input.file.originalname,
  //           checksum,
  //           createdBy: input.createdBy ?? null,
  //         });
  //       } catch (e) {
  //         console.error('Attachment audit failed', e);
  //       }
  //       return { ok: true, id: attachment.id };
  //     } catch (e: any) {
  //       // Handle duplicate checksum (unique on [reportId, checksum])
  //    if (e.code === 'P2002') {
  //   throw new ConflictException('Duplicate attachment already exists.');
  // }
  //       throw e;
  //     }
  //   }

  // ...listForReport/meta/stream unchanged

  async listForReport(reportId: string) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: { formType: true, reportType: true },
    });
    if (report) this.assertLegacyAttachmentReport(report);
    return this.prisma.attachment.findMany({
      where: { reportId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        kind: true,
        filename: true,
        storageKey: true,
        pages: true,
        source: true,
        createdAt: true,
        createdBy: true,
      },
    });
  }

  async meta(id: string) {
    const a = await this.prisma.attachment.findUnique({
      where: { id },
      include: { report: { select: { formType: true, reportType: true } } },
    });
    if (!a) throw new NotFoundException('Attachment not found');
    this.assertLegacyAttachmentReport(a.report);
    const st = await this.storage.stat(a.storageKey).catch(() => null);
    const { report: _report, ...attachment } = a;
    return { ...attachment, size: st?.size ?? null };
  }

  async stream(id: string) {
    const a = await this.prisma.attachment.findUnique({
      where: { id },
      include: { report: { select: { formType: true, reportType: true } } },
    });
    if (!a) throw new NotFoundException('Attachment not found');
    this.assertLegacyAttachmentReport(a.report);
    return this.openAttachment(a);
  }

  // Called only by the guarded SYS report controller/service. The file lookup
  // itself is scoped to the exact report, visibility, and active attachment.
  async streamSystemSuitability(
    reportId: string,
    attachmentId: string,
    actor: { userId: string; role: UserRole },
  ) {
    await this.authorizeSystemSuitabilityRead(actor);
    const a = await this.prisma.attachment.findFirst({
      where: {
        id: attachmentId,
        reportId,
        deletedAt: null,
        report: {
          is: {
            formType: FormType.SYSTEM_SUITABILITY,
            reportType: ReportType.SYSTEM_SUITABILITY_REPORT,
          },
        },
        ...(actor.role === UserRole.SYSTEMADMIN
          ? {}
          : { visibility: { in: ['ALL', 'LAB_ONLY'] } }),
      },
      select: { filename: true, storageKey: true },
    });
    if (!a) throw new NotFoundException('Attachment not found');
    return this.openAttachment(a);
  }

  private async openAttachment(a: {
    filename: string;
    storageKey: string;
  }): Promise<{
    stream: NodeJS.ReadableStream;
    mime: string;
    filename: string;
  }> {
    const ext = path.extname(a.filename).toLowerCase();
    const mime =
      ext === '.pdf'
        ? 'application/pdf'
        : ext === '.png'
          ? 'image/png'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : 'application/octet-stream';

    const stream = await this.storage.createReadStream(a.storageKey);
    return { stream: stream as any, mime, filename: a.filename };
  }

  async remove(id: string) {
    const a = await this.prisma.attachment.findUnique({
      where: { id },
      select: {
        id: true,
        storageKey: true,
        filename: true,
        checksum: true,
        reportId: true,
        createdBy: true,
        report: { select: { formType: true, reportType: true } },
      },
    });

    if (!a) throw new NotFoundException('Attachment not found');
    this.assertLegacyAttachmentReport(a.report);
    try {
      await this.logAttachmentAudit({
        action: 'ATTACHMENT_DELETED',
        reportId: a.reportId,
        attachmentId: a.id,
        filename: a.filename,
        checksum: a.checksum ?? null,
        createdBy: a.createdBy ?? null,
      });
    } catch (e) {
      console.error('Attachment audit failed', e);
    }

    await this.prisma.attachment.delete({
      where: { id },
    });

    await this.storage.delete(a.storageKey).catch(() => {});

    return { ok: true, id };
  }

  private async logAttachmentAudit(args: {
    action: 'ATTACHMENT_UPLOADED' | 'ATTACHMENT_DELETED';
    reportId: string;
    attachmentId?: string | null;
    filename: string;
    checksum?: string | null;
    createdBy?: string | null;
  }) {
    const ctx = getRequestContext() || {};

    const report = await this.prisma.report.findUnique({
      where: { id: args.reportId },
      select: {
        id: true,
        formNumber: true,
        reportNumber: true,
        formType: true,
        clientCode: true,
      },
    });
    const rawUserId = (ctx as any).userId;
    const auditUserId =
      rawUserId && !String(rawUserId).startsWith('m2m:') ? rawUserId : null;

    await this.prisma.auditTrail.create({
      data: {
        action: args.action,
        entity: 'Attachment',
        entityId: args.attachmentId ?? report?.id ?? args.reportId,
        details:
          args.action === 'ATTACHMENT_UPLOADED'
            ? `Attachment uploaded: ${args.filename}`
            : `Attachment deleted: ${args.filename}`,
        changes: {
          filename: args.filename,
          checksum: args.checksum ?? null,
          reportId: args.reportId,
          attachmentId: args.attachmentId ?? null,
          createdBy: args.createdBy ?? null,
          actor: rawUserId ?? null,
        },
        userId: auditUserId,
        role: (ctx as any).role ?? 'SYSTEMADMIN',
        ipAddress: (ctx as any).ip ?? null,
        clientCode: report?.clientCode ?? null,
        formNumber: report?.formNumber ?? null,
        reportNumber: report?.reportNumber ?? null,
        formType: report?.formType ?? null,
      },
    });
  }
}
