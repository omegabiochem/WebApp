import { StorageService } from '../storage/storage.service';
import { Module } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { IdentificationReportController } from './identification-report.controller';
import { IdentificationReportService } from './identification-report.service';

@Module({
  controllers: [IdentificationReportController],
  providers: [PrismaService, StorageService, IdentificationReportService],
})
export class IdentificationReportModule {}
