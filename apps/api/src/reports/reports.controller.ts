import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
  Req,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  Query,
  Res,
} from '@nestjs/common';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { ReportStatus, FormType, ReportType } from '@prisma/client';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  validateAttachmentType,
} from '../attachments/attachment-upload.policy';
import {
  setRequestContext,
  withRequestContext,
} from 'src/common/request-context';
import { IdleTimeoutGuard } from 'src/common/idle-timeout.guard';

type CreateCorrectionsDto = {
  items: { fieldKey: string; message: string }[];
  targetStatus?: ReportStatus;
  reason?: string;
};
type ResolveCorrectionDto = { resolutionNote?: string };
type CreateAttachmentDto = {
  pages?: string;
  checksum?: string;
  source?: string;
  createdBy?: string;
  kind?: 'SIGNED_FORM' | 'RAW_SCAN' | 'OTHER';
};
const slugToFormType = (slug: string): FormType | null => {
  switch (slug) {
    case 'micro-mix':
      return 'MICRO_MIX';
    case 'micro-mix-water':
      return 'MICRO_MIX_WATER';
    case 'environmental':
      return 'ENVIRONMENTAL';
    case 'sterility':
      return 'STERILITY';
    case 'ape':
      return 'APE';
    default:
      return null;
  }
};
export class ChangeStatusDto {
  status!: ReportStatus;
  reason?: string;
  eSignPassword?: string;
  force?: boolean;
  deptRoleForSeq?: 'MICRO' | 'CHEMISTRY' | 'MC';
}
@UseGuards(JwtAuthGuard, IdleTimeoutGuard)
@Controller(['reports', 'reports/micro-mix'])
export class ReportsController {
  constructor(private svc: ReportsService) {}

  // Static routes MUST precede the existing :id and :formType routes.
  @Get('system-suitability/sources')
  suitabilitySources(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.suitabilitySources(req.user, q, page, req.ip);
  }
  @Get('system-suitability/sources/:id')
  suitabilitySource(@Req() req: any, @Param('id') id: string) {
    return this.svc.suitabilitySource(req.user, id, req.ip);
  }
  @Get('system-suitability')
  suitabilityList(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.suitabilityList(req.user, q, page, req.ip);
  }
  @Get('system-suitability/:id/attachments/:attId/file')
  async suitabilityAttachmentFile(
    @Req() req: any,
    @Param('id') id: string,
    @Param('attId') attId: string,
    @Res() res: Response,
  ) {
    const file = await withRequestContext(
      { userId: req.user?.userId, role: req.user?.role, ip: req.ip },
      () => this.svc.suitabilityAttachmentFile(req.user, id, attId, req.ip),
    );
    res.attachment(file.filename);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    file.stream.on('error', (error: Error) => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    res.on('close', () => {
      const stream = file.stream as NodeJS.ReadableStream & {
        destroy?: () => void;
      };
      stream.destroy?.();
    });
    file.stream.pipe(res);
  }
  @Get('system-suitability/:id/attachments')
  suitabilityAttachments(@Req() req: any, @Param('id') id: string) {
    return this.svc.suitabilityAttachments(req.user, id, req.ip);
  }
  @Get('system-suitability/:id')
  suitabilityGet(@Req() req: any, @Param('id') id: string) {
    return this.svc.suitabilityGet(req.user, id, req.ip);
  }
  @Post('system-suitability/batch')
  suitabilityCreateBatch(@Req() req: any, @Body() body: unknown) {
    return this.svc.suitabilityCreateBatch(req.user, body, req.ip);
  }
  @Post('system-suitability')
  suitabilityCreate(@Req() req: any, @Body() body: unknown) {
    return this.svc.suitabilityCreate(req.user, body, req.ip);
  }
  @Patch('system-suitability/:id')
  suitabilityUpdate(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.suitabilityUpdate(req.user, id, body, req.ip);
  }
  @Post('system-suitability/:id/sign')
  suitabilitySign(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.suitabilitySign(req.user, id, body, req.ip);
  }

  // ID routes must appear before the generic :id / :formType handlers.
  @Get('identification/sources')
  identificationSources(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.identificationSources(req.user, q, page);
  }
  @Get('identification')
  identificationList(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.identificationList(req.user, q, page);
  }
  @Get('identification/:id/attachments/:attId/file')
  async identificationAttachmentFile(
    @Req() req: any,
    @Param('id') id: string,
    @Param('attId') attId: string,
    @Res() res: Response,
  ) {
    const f = await this.svc.identificationAttachmentFile(req.user, id, attId);
    res.attachment(f.filename);
    res.type(f.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.on('error', (e: Error) => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(e);
    });
    res.on('close', () => {
      (
        f.stream as NodeJS.ReadableStream & { destroy?: () => void }
      ).destroy?.();
    });
    f.stream.pipe(res);
  }
  @Get('identification/:id/attachments')
  identificationAttachments(@Req() req: any, @Param('id') id: string) {
    return this.svc.identificationAttachments(req.user, id);
  }
  @Get('identification/:id')
  identificationGet(@Req() req: any, @Param('id') id: string) {
    return this.svc.identificationGet(req.user, id);
  }
  @Post('identification')
  identificationCreate(@Req() req: any, @Body() body: unknown) {
    return this.svc.identificationCreate(req.user, body, req.ip);
  }
  @Patch('identification/:id')
  identificationUpdate(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.identificationUpdate(req.user, id, body, req.ip);
  }
  @Post('identification/:id/sign')
  identificationSign(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.identificationSign(req.user, id, body, req.ip);
  }

  @Post('identification/:id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_ATTACHMENT_SIZE_BYTES, files: 1 },
      fileFilter: (_req, file, cb) => {
        try {
          validateAttachmentType(file);
          cb(null, true);
        } catch (e) {
          cb(e as Error, false);
        }
      },
    }),
  )
  identificationUpload(
    @Req() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('expectedVersion') version: string,
  ) {
    if (!file) throw new BadRequestException('File required');
    return this.svc.identificationUpload(req.user, id, file, version, req.ip);
  }

  // Released client reports: static paths before generic report routes.
  @Get('lab-report-release/:kind/:id/state')
  clientLabReleaseState(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    return this.svc.clientLabReleaseState(req.user, kind, id);
  }
  @Post('lab-report-release/:kind/:id/release')
  clientLabReleasePublish(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.svc.clientLabReleasePublish(req.user, kind, id, body, req.ip);
  }
  @Post('lab-report-release/:kind/:id/revoke')
  clientLabReleaseRevoke(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() body: any,
  ) {
    return this.svc.clientLabReleaseRevoke(req.user, kind, id, body, req.ip);
  }
  @Get('lab-report-release/:kind/:id/attachments/:attId/file')
  async clientLabReleaseFile(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Param('attId') attId: string,
    @Res() res: Response,
  ) {
    const f = await withRequestContext(
      { userId: req.user?.userId, role: req.user?.role, ip: req.ip },
      () => this.svc.clientLabReleaseFile(req.user, kind, id, attId),
    );
    res.attachment(f.filename);
    res.type(f.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    f.stream.on('error', (e: Error) => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(e);
    });
    res.on('close', () => {
      (f.stream as any).destroy?.();
    });
    f.stream.pipe(res);
  }
  @Get('lab-report-release/:kind/:id')
  clientLabReleaseRead(
    @Req() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.svc.clientLabReleaseRead(req.user, kind, id);
  }

  @Post(':formType')
  createWithParam(
    @Req() req: any,
    @Param('formType') formTypeSlug: string,
    @Body() body: any,
  ) {
    const formType = slugToFormType(formTypeSlug);
    if (!formType)
      throw new BadRequestException(`Unknown form type: ${formTypeSlug}`);
    return this.svc.createDraft(req.user, { ...body, formType });
  }
  @Post()
  create(@Req() req: any, @Body() body: any) {
    const formType: FormType | undefined = body?.formType;
    return this.svc.createDraft(req.user, {
      ...body,
      formType: formType ?? 'MICRO_MIX',
    });
  }
  @Get('ape-child/by-parent')
  getApeChildByParent(
    @Query('parentReportId') parentReportId: string,
    @Query('reportType') reportType: ReportType,
  ) {
    return this.svc.findApeChildByParent(parentReportId, reportType);
  }
  @Get(':id')
  get(@Req() req: any, @Param('id') id: string) {
    return this.svc.get(id, req.user);
  }
  @Get()
  findAll(@Req() req: any) {
    return this.svc.findAll(req.user);
  }
  @Patch(':id')
  patch(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const reasonFromHeader = req.headers['x-change-reason'] as
      | string
      | undefined;
    const eSignFromHeader = req.headers['x-esign-password'] as
      | string
      | undefined;
    setRequestContext({
      userId: req.user?.userId,
      role: req.user?.role,
      ip: req.ip,
      reason: body?.reason ?? reasonFromHeader ?? null,
      eSignPassword: body?.eSignPassword ?? eSignFromHeader,
    });
    return this.svc.update(req.user, id, body);
  }
  @Patch(':id/status')
  updateStatus(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const reasonFromHeader = req.headers['x-change-reason'] as
      | string
      | undefined;
    const eSignFromHeader = req.headers['x-esign-password'] as
      | string
      | undefined;
    return withRequestContext(
      {
        userId: req.user?.userId,
        role: req.user?.role,
        ip: req.ip,
        reason: body?.reason ?? reasonFromHeader,
        eSignPassword: body?.eSignPassword ?? eSignFromHeader,
      },
      () => this.svc.update(req.user, id, body),
    );
  }
  @Patch(':id/change-status')
  async changeStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: ChangeStatusDto,
  ) {
    return withRequestContext(
      {
        userId: req.user.userId,
        role: req.user.role,
        ip: req.ip,
        reason: dto.reason,
        eSignPassword: dto.eSignPassword,
      },
      () => this.svc.changeStatus(req.user, id, dto),
    );
  }
  @Post(':id/corrections')
  createCorrections(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: CreateCorrectionsDto,
  ) {
    return this.svc.createCorrections(req.user, id, body);
  }
  @Get(':id/corrections')
  listCorrections(@Req() req: any, @Param('id') id: string) {
    return this.svc.listCorrections(id, req.user);
  }
  @Patch(':id/corrections/:cid')
  resolveCorrection(
    @Req() req: any,
    @Param('id') id: string,
    @Param('cid') cid: string,
    @Body() body: ResolveCorrectionDto,
  ) {
    return this.svc.resolveCorrection(req.user, id, cid, body);
  }
  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file'))
  async addAttachment(
    @Req() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: CreateAttachmentDto,
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.svc.addAttachment(req.user, id, file, body);
  }
  @Get(':id/attachments')
  async listAttachments(@Req() req: any, @Param('id') id: string) {
    return this.svc.listAttachments(id, req.user);
  }
}
