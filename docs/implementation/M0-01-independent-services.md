# M0-01 — Independent Services & Per-Service Infra (tasks 0.1–0.4)

## Decision
Every service is **fully independent**: own folder, own dependencies/lockfile, own database, own Redis, own logs, own Docker setup. **No shared packages.** If a service needs something from another, it calls that service's internal API.

## Layout
```
services/
  gateway/  auth/  core/  billing/  notify/
    package.json  pnpm-lock.yaml  tsconfig.json  .env  Dockerfile
    docker-compose.yml     ← this service's OWN Postgres + Redis (+ Mailpit for notify)
    db/init/01-roles.sql   ← non-superuser app role (cannot bypass Row-Level Security)
    migrations/            ← this service's SQL migrations
    src/main.ts  src/lib/  ← startup + the service's own copy of the plumbing code
    test/  logs/  scripts/
scaffold/create-service.mjs  ← creates a new service folder (one-time copy of src/lib)
scripts/infra.sh             ← start/stop every service's infra
```

| Service | App port | DB port | Redis port |
|---|---|---|---|
| gateway | 4100 | – | 6390 |
| auth | 4101 | 5441 | 6391 |
| core | 4102 | 5442 | 6392 |
| billing | 4103 | 5443 | 6393 |
| notify | 4104 | 5444 | 6394 (Mailpit UI 8025) |

## How it was built
- `scaffold/create-service.mjs` writes a whole service folder (package.json, tsconfig, compose, Dockerfile, `.env`, DB init SQL, tests, `src/lib`). After generation the service **owns** its copy and can change it freely.
- Each service's compose project is named `sc-<service>` so containers never clash.
- Postgres containers create an **app role** (`core_app` etc., NOBYPASSRLS) — the service never connects as superuser.

## Try it
```bash
cd services/core
docker compose up -d        # only core's postgres + redis
pnpm install && pnpm test   # 44 tests against core's own DB
pnpm dev                    # http://localhost:4102/ready
scripts/infra.sh up         # (from repo root) start everything's infra
```

## Good to know
- Trade-off accepted: the plumbing code is **duplicated** per service. A fix to logging/tenancy/auth must be applied in each service.
- Reset one service's database: `cd services/core && docker compose down -v`.
