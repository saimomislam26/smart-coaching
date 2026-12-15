import * as path from 'node:path';
import { Module } from '@nestjs/common';
import { Pool } from 'pg';
import { bootstrapService, healthModule, runMigrations, requireEnv, loadEnv, OutboxRelay, parseSubscriptions, eventReceiverModule, HandlerRegistration, AuthModule, JwtVerifier } from './lib';
import { TenantModule } from './tenant/tenant.module';
import { TenantService } from './tenant/tenant.service';
import { storageFromEnv } from './files/storage';
import { PlatformService } from './tenant/platform.service';
import { AttendanceJobsService } from './attendance/attendance-jobs.service';
import { AttendanceService } from './attendance/attendance.service';
import { ScheduleService } from './schedule/schedule.service';
import { ImportService } from './people/import.service';
import { PeopleService } from './people/people.service';
import { PlanExpiryService } from './tenant/plan-expiry.service';
import { auditHandlers } from './audit/audit-events';
import { feeNoticeHandlers } from './people/fee-notices';
import { HttpAuthProvisioner } from './tenant/auth-provisioner';
import { PlanOnlineService } from './tenant/plan-online.service';

loadEnv();
const SERVICE = 'core';
const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
const { storage, kind: storageKind } = storageFromEnv();
const provisioner = new HttpAuthProvisioner(process.env.AUTH_URL ?? 'http://localhost:4101', requireEnv('AUTH_INTERNAL_SECRET'));
const platformService = new PlatformService(pool, provisioner);
const planExpiry = new PlanExpiryService(pool, platformService, new PlanOnlineService(pool, platformService));
const attendanceJobs = new AttendanceJobsService(pool, new AttendanceService(pool, new ScheduleService(pool)));   // low-attendance and monthly-summary emails
const importWorker = new ImportService(pool, new PeopleService(pool, provisioner));      // picks up (and resumes) bulk import jobs
let relay: OutboxRelay | undefined;

// Event handlers this service reacts to (add as features arrive), e.g.
// { pattern: 'enrollment.approved', handler: async (evt, db) => { ... } }
const handlers: HandlerRegistration[] = [...auditHandlers, ...feeNoticeHandlers];

@Module({
  imports: [
    healthModule(SERVICE, [{ name: 'postgres', check: () => pool.query('SELECT 1') }]),
    eventReceiverModule({ serviceName: SERVICE, pool, handlers }),
    AuthModule.forRoot(JwtVerifier.fromJwksUrl(`${process.env.AUTH_URL ?? 'http://localhost:4101'}/.well-known/jwks.json`)),
    TenantModule.register(pool, provisioner, storage),
  ],
})
class AppModule {}

bootstrapService({
  serviceName: SERVICE,
  defaultPort: 4102,
  module: AppModule,
  onReady: async (logger) => {
    const applied = await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'), (m) => logger.info({ event: 'migrations.applied' }, m));
    logger.info({ event: 'db.connected', applied }, 'database ready');
    await storage.ensureReady().then(() => logger.info({ event: 'storage.ready', kind: storageKind }, `file storage ready (${storageKind})`)).catch((e) => logger.warn({ event: 'storage.unavailable', kind: storageKind }, `file storage not ready (${storageKind}): ${String(e)}`));
    await new TenantService(pool, undefined as any, undefined as any).ensureDemoTenant();
    relay = new OutboxRelay(pool, { serviceName: SERVICE, subscriptions: parseSubscriptions() }, logger);
    relay.start();
    planExpiry.start();
    importWorker.start();
    attendanceJobs.start();
  },
  onShutdown: async () => { relay?.stop(); planExpiry.stop(); importWorker.stop(); attendanceJobs.stop(); await pool.end(); },
}).catch((e) => { console.error(e); process.exit(1); });
