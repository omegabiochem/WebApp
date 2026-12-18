import { Module } from '@nestjs/common';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';
import { PrismaService } from 'prisma/prisma.service';
import { DashboardReportModule } from '../dashboards/dashboard-report.module';
@Module({
  imports: [DashboardReportModule],
  controllers: [TemplatesController],
  providers: [TemplatesService, PrismaService],
})
export class TemplatesModule {}
