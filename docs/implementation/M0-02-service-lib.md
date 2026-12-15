# M0-02 — Plumbing Inside Each Service: `src/lib` (tasks 0.5–0.8)

Each service has the same starter modules in `src/lib` (its own copy — not a shared package).

## tenancy.ts — tenant isolation (0.5)
`withTenant(pool, tenantId, fn)` runs a transaction with `app.tenant_id` set; Postgres Row-Level Security then shows only that tenant's rows. `rlsSql(table)` turns RLS on. Tests (real Postgres): isolation, no-tenant = no rows, cross-tenant insert blocked, update/delete touch 0 rows, no leak between pooled connections, bad ids rejected, rollback.

## internal/ — calling another service safely (0.7)
- **Provider side:** routes under `/internal/*` use `InternalAuthGuard`. Callers prove themselves with an HMAC-SHA256 signature over `timestamp.method.path.sha256(body)`; secrets come from this service's `INTERNAL_KEYS` (`{"core":"secret"}`).
- **Caller side:** `InternalClient({caller, secret, baseUrl})` signs requests, adds `x-request-id`, has a timeout, and retries only GETs.
- Tests: valid request ok; tampered body/path/method rejected; wrong secret, unknown caller, impersonation rejected; replay older than 5 minutes rejected.

## events/ — events between services without a shared broker (0.6)
1. In the same DB transaction as a business change: `enqueueEvent(db, {type, payload})` → row in `outbox`.
2. `OutboxRelay` (started in `main.ts`) copies each outbox row to `outbox_deliveries` for every matching subscriber in `EVENT_SUBSCRIPTIONS`, then POSTs it **signed** to the subscriber's `/internal/events`. Failures retry with backoff; after max attempts the delivery is marked `dead`.
3. The subscriber's `eventReceiverModule` verifies the signature and runs matching handlers once per `event_id` (`processed_events`), in one transaction.
Tests: delivered once and signed; rollback ⇒ nothing sent; unsubscribed events ignored; retry then success; dead after max; duplicates skipped; handler failure rolls back so retry works.

## auth/ — who are you, what may you do (0.7)
JWT verify (RS256, from public key or the auth service's JWKS), global guard, `@Public()`, `@RequirePermission('x.y.z')` (wildcards ok), scope helpers for guardians (`linked_student_ids`), students, branches. Tenant id comes only from the verified token.

## Everything else (0.8)
RFC 7807 errors, pagination, Bangladesh phone normalizer, money in paisa, env loader, SQL migration runner (advisory-locked), Nest bootstrap, request context, logger.

## Verified
`pnpm test` in each service: 44 tests (29 in gateway, which has no DB).
End-to-end check: core wrote an event to its own DB → delivered signed to billing (a different service with a different DB); an unsigned call to billing's internal API got 401.

## Versions pinned
NestJS 11, jose 5 (newer majors are ESM-only).
