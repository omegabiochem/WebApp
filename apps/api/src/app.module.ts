import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { SamplesModule } from './samples/samples.module';
import { JwtStrategy } from './common/jwt.strategy';
import { UsersModule } from './users/users.module';
import { APP_GUARD } from '@nestjs/core';
import { RolesGuard } from './common/roles.guard';
import { ReportsModule } from './reports/reports.module';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { BalanceModule } from './balancer/balance.module';
import { PrismaService } from 'prisma/prisma.service';
import { ESignService } from './auth/esign.service';
import { AuditModule } from './audit/audit.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { HealthController } from './health.controller';
import { ChemistryReportsModule } from './reports/chemistryreports.module';
import { ChemistryAttachmentsModule } from './attachments/chemistryattachments.module';
import { RequestContextMiddleware } from './common/context.middleware';
import { FaviconController } from './favicon.controller';
import { MessagesModule } from './messages/messages.module';

import { AttachmentsGlobalModule } from './attachments/attachments.global.module';
import { IpAllowlistMiddleware } from './common/ip-allowlist.middleware';
import { AdminModule } from './admin/admin.module';
import { SupportModule } from './support/support.module';
import { TemplatesModule } from './templates/templates.module';
import { ScheduleModule } from '@nestjs/schedule';
import { SystemAdminDashboardModule } from './dashboards/system-admin-dashboard/system-admin-dashboard.module';
import { ClientDashboardModule } from './dashboards/client-dashboard/client-dashboard.module';
import { AdminDashboardModule } from './dashboards/admin-dashboard/admin-dashboard.module';
import { FrontdeskDashboardModule } from './dashboards/frontdesk-dashboard/frontdesk-dashboard.module';

import { McDashboardModule } from './dashboards/mc-dashboard/mc-dashboard.module';
import { MicroDashboardModule } from './dashboards/micro-dashboard/micro-dashboard.module';
import { QaDashboardModule } from './dashboards/qa-dashboard/qa-dashboard.module';
import { ChemistryDashboardModule } from './dashboards/chemistry-dashboard/chemistry-dashbaord.module';
import { ClientDetailsModule } from './client-details/client-details/client-details.module';
import { BillingModule } from './billing/billing.module';
import { TestingInquiriesModule } from './testinginquiries/testing-inquiries.module';
import { IdentificationReportModule } from './identification-reports/identification-report.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    AuthModule,
    SamplesModule,
    UsersModule,
    ReportsModule,
    BalanceModule,
    AuditModule,
    AttachmentsModule,
    ChemistryReportsModule,
    ChemistryAttachmentsModule,
    MessagesModule,
    AttachmentsGlobalModule,
    AdminModule,
    SupportModule,
    TemplatesModule,
    SystemAdminDashboardModule,
    ClientDashboardModule,
    AdminDashboardModule,
    FrontdeskDashboardModule,
    ChemistryDashboardModule,
    McDashboardModule,
    MicroDashboardModule,
    QaDashboardModule,
    ClientDetailsModule,
    BillingModule,
    TestingInquiriesModule,
    IdentificationReportModule,
  ],
  controllers: [HealthController, FaviconController],
  providers: [
    JwtStrategy,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    PrismaService,
    ESignService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(RequestContextMiddleware, IpAllowlistMiddleware)
      .forRoutes('*');
  }
}
