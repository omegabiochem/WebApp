import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  validateAttachmentType,
} from '../attachments/attachment-upload.policy';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { IdleTimeoutGuard } from '../common/idle-timeout.guard';
import { IdentificationReportService } from './identification-report.service';

@UseGuards(JwtAuthGuard, IdleTimeoutGuard)
@Controller('identification-reports')
export class IdentificationReportController {
  constructor(private readonly svc: IdentificationReportService) {}
  @Get('sources') sources(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.sources(req.user, q, page);
  }
  @Get() list(
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
  ) {
    return this.svc.list(req.user, q, page);
  }
  @Get(':id') get(@Req() req: any, @Param('id') id: string) {
    return this.svc.get(req.user, id);
  }
  @Post() create(@Req() req: any, @Body() body: unknown) {
    return this.svc.create(req.user, body, req.ip);
  }
  @Patch(':id') update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.svc.update(req.user, id, body, req.ip);
  }

  @Get(':id/attachments') attachments(
    @Req() req: any,
    @Param('id') id: string,
  ) {
    return this.svc.attachments(req.user, id);
  }
  @Get(':id/attachments/:attId/file') async file(
    @Req() req: any,
    @Param('id') id: string,
    @Param('attId') attId: string,
    @Res() res: Response,
  ) {
    const f = await this.svc.attachmentFile(req.user, id, attId);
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
  @Post(':id/attachments')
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
  upload(
    @Req() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('expectedVersion') version: string,
  ) {
    if (!file) throw new BadRequestException('File required');
    return this.svc.upload(req.user, id, file, version, req.ip);
  }
}
