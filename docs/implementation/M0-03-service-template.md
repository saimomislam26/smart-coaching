# M0-03 — Service Template & Startup (task 0.9)

Five services were generated: **gateway 4100, auth 4101, core 4102, billing 4103, notify 4104**.

## Startup (`bootstrapService` in each service's `src/lib/nest`)
1. Load the service's own `.env`, create logger → `app.starting`.
2. Nest with request-id middleware, RFC 7807 error filter, validation pipe, raw body (needed to verify signatures).
3. Listen; then (DB services) run `migrations/*.sql` on the service's own DB and start the outbox relay.
4. `app.ready`. SIGTERM/SIGINT → clean close and log flush.

## Built-in endpoints
`GET /health` (up), `GET /ready` (own Postgres reachable, else 503), `POST /internal/events` (signed, DB services only).

## Configuration (`.env`, per service)
`DATABASE_URL`, `REDIS_URL`, `INTERNAL_KEYS` (who may call me), `EVENT_SUBSCRIPTIONS` (who I send events to), `LOG_*`.
Dev wiring already set: core → billing for `enrollment.*` events with a dev secret.

## Docker
Each service has its own `Dockerfile` and a compose profile: `docker compose --profile app up -d --build` runs the service + its own DB/Redis.

## Adding a feature
Code in `src/<feature>/`, SQL in `migrations/0001_xxx.sql` (use `public.`), import the module in `AppModule` in `main.ts`.
