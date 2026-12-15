# billing service

Independent service: own dependencies, own Postgres database, own Redis, own logs, own Docker setup.
Talks to other services only through their signed **/internal** HTTP APIs (see `src/lib/internal`) and signed event deliveries (`src/lib/events`).

```bash
docker compose up -d     # own infra
pnpm install && pnpm build
pnpm dev                 # runs on :4103
pnpm test
```
