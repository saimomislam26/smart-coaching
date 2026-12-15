import { DynamicModule, Module } from '@nestjs/common';
import type { Pool } from 'pg';
import { AcademicController } from '../academic/academic.controller';
import { AcademicService } from '../academic/academic.service';
import { EnrollmentService } from '../people/enrollment.service';
import { BulkController } from '../people/bulk.controller';
import { BulkService } from '../people/bulk.service';
import { ImportService } from '../people/import.service';
import { AttendanceController } from '../attendance/attendance.controller';
import { AttendanceService } from '../attendance/attendance.service';
import { AttendanceJobsService } from '../attendance/attendance-jobs.service';
import { ScheduleController } from '../schedule/schedule.controller';
import { ScheduleService } from '../schedule/schedule.service';
import { AuditController, AuditService } from '../audit/audit.controller';
import { AnnouncementsController, AnnouncementsService } from '../announcements/announcements.controller';
import { PeopleController } from '../people/people.controller';
import { PrivacyController } from '../people/privacy.controller';
import { PrivacyService } from '../people/privacy.service';
import { PeopleService } from '../people/people.service';
import { AUTH_PROVISIONER, AuthProvisioner } from './auth-provisioner';
import { ConfigController } from './config.controller';
import { ConfigService } from './config.service';
import { DummyPlanPayments, PLAN_PAYMENTS, PlanPayments } from './payments';
import { PlanExpiryService } from './plan-expiry.service';
import { PlanOnlineService } from './plan-online.service';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { FilesController } from '../files/files.controller';
import { FilesService } from '../files/files.service';
import { FILE_STORAGE, FileStorage } from '../files/s3';
import { InternalController } from './internal.controller';
import { PlansAdminController, PlansAdminService } from './plans-admin';
import { TenantController } from './tenant.controller';
import { PG_POOL, TenantService } from './tenant.service';

@Module({})
export class TenantModule {
  static register(pool: Pool, provisioner: AuthProvisioner, storage: FileStorage, payments: PlanPayments = new DummyPlanPayments()): DynamicModule {
    return {
      module: TenantModule,
      controllers: [InternalController, PlansAdminController, TenantController, ConfigController, PlatformController, FilesController, AcademicController, ScheduleController, AttendanceController, AuditController, AnnouncementsController, BulkController, PrivacyController, PeopleController],
      providers: [{ provide: PG_POOL, useValue: pool }, { provide: AUTH_PROVISIONER, useValue: provisioner }, { provide: FILE_STORAGE, useValue: storage }, { provide: PLAN_PAYMENTS, useValue: payments }, PlanOnlineService, TenantService, AuditService, AnnouncementsService, ConfigService, PlatformService, FilesService, PlanExpiryService, AcademicService, PeopleService, PrivacyService, EnrollmentService, ImportService, BulkService, PlansAdminService, ScheduleService, AttendanceService, AttendanceJobsService],
      exports: [PlanExpiryService, ImportService, AttendanceJobsService],
    };
  }
}
