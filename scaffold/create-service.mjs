#!/usr/bin/env node
// Scaffolds a NEW, fully independent service folder (own deps, DB, Redis, compose, Dockerfile, copy of lib).
// After generation the service owns its copy of src/lib — nothing is shared at runtime or build time.
// Usage: node scaffold/create-service.mjs <name> <appPort> <dbPort|none> <redisPort> [--mailpit]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [name, appPort, dbPortArg, redisPort, ...flags] = process.argv.slice(2);
if (!name || !appPort || !dbPortArg || !redisPort) { console.error('usage: create-service <name> <appPort> <dbPort|none> <redisPort> [--mailpit]'); process.exit(1); }
const hasDb = dbPortArg !== 'none';
const here = path.dirname(fileURLToPath(import.meta.url));
const dest = path.resolve(here, '..', 'services', name);
const w = (rel, content) => { const f = path.join(dest, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
const copy = (from, to) => fs.cpSync(from, path.join(dest, to), { recursive: true });

fs.mkdirSync(dest, { recursive: true });
copy(path.join(here, 'lib'), 'src/lib');
const tests = ['logging.test.ts', 'util.test.ts', 'auth.test.ts', 'internal.test.ts', ...(hasDb ? ['migrate.test.ts', 'rls.test.ts', 'events.test.ts'] : [])];
for (const t of tests) copy(path.join(here, 'test', t), `test/${t}`);

const dbUser = `${name}_app`, dbPass = `${name}_dev_pw`, dbName = name;
const hostDbUrl = hasDb ? `postgres://${dbUser}:${dbPass}@localhost:${dbPortArg}/${dbName}` : '';

w('package.json', JSON.stringify({
  name: `${name}-service`, version: '0.1.0', private: true, main: 'dist/main.js',
  scripts: { build: 'tsc -p tsconfig.json', typecheck: 'tsc -p tsconfig.json --noEmit', start: 'node dist/main.js', dev: 'tsc -p tsconfig.json && node dist/main.js', test: 'vitest run --pool=forks --no-file-parallelism',
    'logs:tail': 'node scripts/logs-tail.mjs', 'logs:trace': 'node scripts/logs-trace.mjs', 'logs:clean': 'node scripts/logs-clean.mjs' },
}, null, 2) + '\n');
w('pnpm-workspace.yaml', 'allowBuilds:\n  esbuild: true\n');
w('tsconfig.json', JSON.stringify({
  compilerOptions: { target: 'ES2022', module: 'node16', moduleResolution: 'node16', lib: ['ES2022'], strict: true, esModuleInterop: true, skipLibCheck: true, declaration: false, sourceMap: true, experimentalDecorators: true, emitDecoratorMetadata: true, forceConsistentCasingInFileNames: true, resolveJsonModule: true, outDir: 'dist', rootDir: 'src' },
  include: ['src'],
}, null, 2) + '\n');
for (const s of ['logs-tail', 'logs-trace', 'logs-clean']) copy(path.join(here, '..', 'scripts', `${s}.mjs`), `scripts/${s}.mjs`);

// ---- main.ts
if (hasDb) {
  w('src/main.ts', `import * as path from 'node:path';
import { Module } from '@nestjs/common';
import { Pool } from 'pg';
import { bootstrapService, healthModule, runMigrations, requireEnv, loadEnv, OutboxRelay, parseSubscriptions, eventReceiverModule, HandlerRegistration } from './lib';

loadEnv();
const SERVICE = '${name}';
const pool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
let relay: OutboxRelay | undefined;

// Event handlers this service reacts to (add as features arrive), e.g.
// { pattern: 'enrollment.approved', handler: async (evt, db) => { ... } }
const handlers: HandlerRegistration[] = [];

@Module({
  imports: [
    healthModule(SERVICE, [{ name: 'postgres', check: () => pool.query('SELECT 1') }]),
    eventReceiverModule({ serviceName: SERVICE, pool, handlers }),
  ],
})
class AppModule {}

bootstrapService({
  serviceName: SERVICE,
  defaultPort: ${appPort},
  module: AppModule,
  onReady: async (logger) => {
    const applied = await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'), (m) => logger.info({ event: 'migrations.applied' }, m));
    logger.info({ event: 'db.connected', applied }, 'database ready');
    relay = new OutboxRelay(pool, { serviceName: SERVICE, subscriptions: parseSubscriptions() }, logger);
    relay.start();
  },
  onShutdown: async () => { relay?.stop(); await pool.end(); },
}).catch((e) => { console.error(e); process.exit(1); });
`);
  w('migrations/.gitkeep', '');
  w('db/init/01-roles.sql', `-- Runs once when this service's database container is first created.
-- The service connects as a normal (non-superuser) role so Row-Level Security cannot be bypassed.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE ROLE ${dbUser} LOGIN PASSWORD '${dbPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT ALL ON SCHEMA public TO ${dbUser};
GRANT CREATE ON DATABASE ${dbName} TO ${dbUser};  -- lets tests use throwaway schemas
`);
} else {
  w('src/main.ts', `import { bootstrapService, healthModule } from './lib';

// ${name}: stateless edge. Routing + JWT verification + rate limiting (own Redis) arrive in task 1.6.
bootstrapService({ serviceName: '${name}', defaultPort: ${appPort}, module: healthModule('${name}') }).catch((e) => { console.error(e); process.exit(1); });
`);
}

// ---- env
const env = `# ${name} service — local config (independent of every other service)
${name.toUpperCase()}_PORT=${appPort}
${hasDb ? `DATABASE_URL=${hostDbUrl}\n` : ''}REDIS_URL=redis://localhost:${redisPort}
# Services allowed to call THIS service's /internal API: {"<caller>":"<shared secret>"}
INTERNAL_KEYS={}
# Events this service publishes: [{"pattern":"enrollment.*","url":"http://localhost:<port>/internal/events","secret":"<secret the subscriber registered for us>"}]
EVENT_SUBSCRIPTIONS=[]
LOG_DIR=./logs
LOG_LEVEL=debug
LOG_WINDOW_MINUTES=10
`;
w('.env', env); w('.env.example', env);
w('.gitignore', 'node_modules/\ndist/\nlogs/\n.env\n');
w('.dockerignore', 'node_modules\ndist\nlogs\n.env\ntest\n');

// ---- compose (own DB + own Redis [+ mailpit])
w('docker-compose.yml', `# ${name}: its own infrastructure. Start: docker compose up -d   (add --profile app to run the service itself in Docker)
name: sc-${name}
services:
${hasDb ? `  db:
    image: postgres:16
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: ${dbName}
    ports: ["${dbPortArg}:5432"]
    volumes:
      - dbdata:/var/lib/postgresql/data
      - ./db/init:/docker-entrypoint-initdb.d:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres -d ${dbName}"]
      interval: 5s
      timeout: 3s
      retries: 10
` : ''}  redis:
    image: redis:7-alpine
    ports: ["${redisPort}:6379"]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 10
${flags.includes('--mailpit') ? `  mailpit:
    image: axllent/mailpit:latest
    ports: ["1025:1025", "8025:8025"]
` : ''}  app:
    profiles: ["app"]
    build: .
    env_file: .env
    environment:
      ${hasDb ? 'DATABASE_URL: ' + `postgres://${dbUser}:${dbPass}@db:5432/${dbName}\n      ` : ''}REDIS_URL: redis://redis:6379
      LOG_DIR: /app/logs
    ports: ["${appPort}:${appPort}"]
    volumes: ["./logs:/app/logs"]
${hasDb ? '    depends_on:\n      db: { condition: service_healthy }\n' : ''}${hasDb ? 'volumes:\n  dbdata:\n' : ''}`);

w('Dockerfile', `FROM node:22-alpine AS build
RUN npm i -g pnpm@12.16.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm build

FROM node:22-alpine
RUN npm i -g pnpm@12.16.1
ENV NODE_ENV=production LOG_DIR=/app/logs
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY --from=build /app/dist ./dist
${hasDb ? 'COPY migrations ./migrations\n' : ''}RUN mkdir -p /app/logs && chown -R node:node /app
USER node
CMD ["node", "dist/main.js"]
`);
w('README.md', `# ${name} service

Independent service: own dependencies, own ${hasDb ? 'Postgres database, ' : ''}own Redis, own logs, own Docker setup.
Talks to other services only through their signed **/internal** HTTP APIs (see \`src/lib/internal\`) and signed event deliveries (\`src/lib/events\`).

\`\`\`bash
docker compose up -d     # own infra
pnpm install && pnpm build
pnpm dev                 # runs on :${appPort}
pnpm test
\`\`\`
`);
console.log(`created services/${name}`);
