import * as path from 'node:path';
import { Module } from '@nestjs/common';
import { Pool } from 'pg';
import { bootstrapService, healthModule, runMigrations, requireEnv, loadEnv, OutboxRelay, parseSubscriptions, eventReceiverModule, HandlerRegistration, AuthModule, JwtVerifier } from './lib';
import { FeePlansModule } from './fees/fee-plans.module';
import { CollectModule } from './collect/collect.module';
import { InvoicesService } from './collect/invoices.service';
import { JobsService } from './collect/jobs.service';
import { OnlineService } from './collect/online.service';
import { PaymentsService } from './collect/payments.service';
import { projectionHandlers } from './projections';

loadEnv();
const SERVICE = 'billing';
const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
let relay: OutboxRelay | undefined;
// late fees, overdue messages, automatic invoices, and online payments we never heard back about
const jobs = new JobsService(pool, new InvoicesService(pool), new OnlineService(pool, new PaymentsService(pool)));

// Event handlers this service reacts to: its own copy of students and enrollments (fees and invoices build on it).
const handlers: HandlerRegistration[] = [...projectionHandlers];

@Module({
  imports: [
    healthModule(SERVICE, [{ name: 'postgres', check: () => pool.query('SELECT 1') }]),
    eventReceiverModule({ serviceName: SERVICE, pool, handlers }),
    AuthModule.forRoot(JwtVerifier.fromJwksUrl(`${process.env.AUTH_URL ?? 'http://localhost:4101'}/.well-known/jwks.json`)),
    FeePlansModule.register(pool),
    CollectModule.register(pool),
  ],
})
class AppModule {}

bootstrapService({
  serviceName: SERVICE,
  defaultPort: 4103,
  module: AppModule,
  onReady: async (logger) => {
    const applied = await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'), (m) => logger.info({ event: 'migrations.applied' }, m));
    logger.info({ event: 'db.connected', applied }, 'database ready');
    relay = new OutboxRelay(pool, { serviceName: SERVICE, subscriptions: parseSubscriptions() }, logger);
    relay.start();
    jobs.start((tenant, e) => logger.warn({ event: 'billing.job_failed', tenant, error: { message: String(e) } }, 'billing job failed'));
  },
  onShutdown: async () => { relay?.stop(); jobs.stop(); await pool.end(); },
}).catch((e) => { console.error(e); process.exit(1); });
