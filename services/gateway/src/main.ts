import { Module } from '@nestjs/common';
import { bootstrapService, healthModule, loadEnv, JwtVerifier } from './lib';
import { configFromEnv } from './edge/config';
import { GatewayModule } from './edge/gateway.module';

loadEnv();
const cfg = configFromEnv();
// Access tokens are verified against the Auth service's public keys (cached, rotated automatically).
const verifier = JwtVerifier.fromJwksUrl(`${cfg.upstreams.auth}/.well-known/jwks.json`);

class AppModule {}
(Module({ imports: [healthModule('gateway', [{ name: 'auth', check: async () => { const r = await fetch(`${cfg.upstreams.auth}/health`); if (!r.ok) throw new Error('down'); } }]), GatewayModule.register(cfg, verifier)] }) as any)(AppModule);

// gateway: stateless edge — routing, JWT verification, rate limiting, CORS, client-log intake.
bootstrapService({ serviceName: 'gateway', defaultPort: 4100, module: AppModule }).catch((e) => { console.error(e); process.exit(1); });
