import * as path from 'node:path';
import { Module } from '@nestjs/common';
import { Pool } from 'pg';
import { bootstrapService, healthModule, runMigrations, requireEnv, loadEnv, OutboxRelay, parseSubscriptions, eventReceiverModule, HandlerRegistration, AuthModule, JwtVerifier } from './lib';

loadEnv();
const SERVICE = 'notify';
const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
let purgeTimer: NodeJS.Timeout | undefined;
let relay: OutboxRelay | undefined;

// Event handlers this service reacts to (add as features arrive), e.g.
// { pattern: 'enrollment.approved', handler: async (evt, db) => { ... } }
import { InboxModule } from './inbox/inbox';
import { purgeOldDeliveries, setDeliveryLogPool } from './inbox/delivery-log';
import { buildHandlers } from './email/handlers';
const handlers: HandlerRegistration[] = buildHandlers();

@Module({
  imports: [
    healthModule(SERVICE, [{ name: 'postgres', check: () => pool.query('SELECT 1') }]),
    eventReceiverModule({ serviceName: SERVICE, pool, handlers }),
    AuthModule.forRoot(JwtVerifier.fromJwksUrl(`${process.env.AUTH_URL ?? 'http://localhost:4101'}/.well-known/jwks.json`)),
    InboxModule.register(pool),
  ],
})
class AppModule {}

bootstrapService({
  serviceName: SERVICE,
  defaultPort: 4104,
  module: AppModule,
  onReady: async (logger) => {
    const applied = await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'), (m) => logger.info({ event: 'migrations.applied' }, m));
    logger.info({ event: 'db.connected', applied }, 'database ready');
    setDeliveryLogPool(pool);
    // delivery log keeps 90 days: clean up at start and then every 24 hours
    const purge = () => purgeOldDeliveries().then((n) => { if (n) logger.info({ event: 'delivery_log.purged', removed: n }, 'old delivery-log rows removed'); }).catch((e) => logger.warn({ event: 'delivery_log.purge_failed', error: { message: String(e) } }, 'delivery-log clean-up failed'));
    void purge(); purgeTimer = setInterval(purge, 24 * 3600_000);
    relay = new OutboxRelay(pool, { serviceName: SERVICE, subscriptions: parseSubscriptions() }, logger);
    relay.start();
  },
  onShutdown: async () => { relay?.stop(); if (purgeTimer) clearInterval(purgeTimer); await pool.end(); },
}).catch((e) => { console.error(e); process.exit(1); });
