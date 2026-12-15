# Smart Coaching Center Management Platform

Fully independent services (own folder, own dependencies, own database, own Redis, own logs, own Docker setup).
Services talk only through signed **/internal** HTTP APIs and signed event deliveries from each service's outbox.

| Service | Folder | Port | DB port | Redis port |
|---|---|---|---|---|
| gateway | `services/gateway` | 4100 | – | 6390 |
| auth | `services/auth` | 4101 | 5441 | 6391 |
| core | `services/core` | 4102 | 5442 | 6392 |
| billing | `services/billing` | 4103 | 5443 | 6393 |
| notify | `services/notify` | 4104 | 5444 | 6394 (+ Mailpit UI 8025) |

| Frontend | Folder | Port |
|---|---|---|
| Admin panel (center staff + platform) | `frontends/admin-panel` | 3100 |
| Main web app (public + student/teacher/guardian) | `frontends/web-app` | 3200 |

```bash
scripts/infra.sh up                      # start all services' own DB/Redis   (or: cd services/core && docker compose up -d)
cd services/core && pnpm install && pnpm dev
cd frontends/admin-panel && pnpm install && pnpm dev     # :3100
```
New service: `node scaffold/create-service.mjs <name> <appPort> <dbPort|none> <redisPort>` — copies a starter `src/lib` into the new folder; after that the service owns its copy.

Docs: `docs/` (plan, architecture, schema, API, task plan) · `docs/implementation/` (how each piece was built).

## Run everything in Docker (only Docker needed)

```bash
scripts/up.sh        # build + start all 5 services (each with its own DB/Redis) and both frontends
scripts/up.sh ps     # status
scripts/up.sh down   # stop (add -v to also wipe data)
```
Website http://localhost:3200 · Admin panel http://localhost:3100 · Gateway :4100 · Auth :4101 · Mail UI http://localhost:8025.
The first build takes a few minutes (it downloads dependencies).

### Demo sign-in (dev only)
Website http://localhost:3200/login — student `01700000003`, teacher `01700000002`, guardian `01700000004` (password `Demo12345`).
Admin panel http://localhost:3100/login — center owner `01700000001` / `Demo12345`, platform admin `admin@smartcoaching.local` / `Admin12345`.
