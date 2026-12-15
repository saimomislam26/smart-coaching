import * as path from 'node:path';
import { Module } from '@nestjs/common';
import { Pool } from 'pg';
import { bootstrapService, healthModule, runMigrations, requireEnv, loadEnv, OutboxRelay, parseSubscriptions, eventReceiverModule, HandlerRegistration, AuthModule, JwtVerifier } from './lib';
import { TokenService } from './security/tokens';
import { IdentityModule } from './identity/identity.module';
import { IdentityService } from './identity/identity.service';
import { seedRbac } from './rbac/seed';
import { linkHandlers } from './identity/link-events';
import { ensurePlatformAdmin, ensureDemoData } from './identity/bootstrap-admin';

loadEnv();
const SERVICE = 'auth';
const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
let relay: OutboxRelay | undefined;

// Event handlers this service reacts to: guardian.link.changed keeps the guardian_links projection current.
const handlers: HandlerRegistration[] = [...linkHandlers];

/** The configured subscriptions, plus the audit trail in Core (signed with the same secret Auth already uses to call Core). */
function subscriptions() {
  const subs = parseSubscriptions();
  const secret = process.env.CORE_INTERNAL_SECRET;
  if (secret && !subs.some((s) => s.pattern === 'audit.*')) subs.push({ pattern: 'audit.*', url: `${process.env.CORE_URL ?? 'http://localhost:4102'}/internal/events`, secret });
  return subs;
}

async function main() {
  const tokens = await TokenService.create();
  const verifier = JwtVerifier.fromJwks(tokens.jwks);

  @Module({
    imports: [
      healthModule(SERVICE, [{ name: 'postgres', check: () => pool.query('SELECT 1') }]),
      eventReceiverModule({ serviceName: SERVICE, pool, handlers }),
      AuthModule.forRoot(verifier),
      IdentityModule.register(pool, tokens),
    ],
  })
  class AppModule {}

  await bootstrapService({
    serviceName: SERVICE,
    defaultPort: 4101,
    module: AppModule,
    onReady: async (logger) => {
      const applied = await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'), (m) => logger.info({ event: 'migrations.applied' }, m));
      logger.info({ event: 'db.connected', applied }, 'database ready');
      await seedRbac(pool);
      logger.info({ event: 'rbac.seeded' }, 'permissions and system roles seeded');
      const idSvc = new IdentityService(pool, tokens);
      await ensurePlatformAdmin(pool, idSvc, logger);
      await ensureDemoData(pool, idSvc, logger);
      relay = new OutboxRelay(pool, { serviceName: SERVICE, subscriptions: subscriptions() }, logger);
      relay.start();
    },
    onShutdown: async () => { relay?.stop(); await pool.end(); },
  });
}
main().catch((e) => { console.error(e); process.exit(1); });
