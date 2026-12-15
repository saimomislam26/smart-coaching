# Logging Specification — Full Lifecycle, 10-Minute Log Objects

Status: Draft v1 · Date: 2026-11-04
Related: `06-PHASE1-TASK-PLAN.md` (task 0.11), `02-MICROSERVICES-ARCHITECTURE.md`

## 1. Requirement

- Log the **whole life cycle** of the system (startup → requests → events → jobs → errors → shutdown), for every service.
- Logs live in a top-level **`logs/`** folder.
- Every entry carries a **timestamp**.
- **Every 10 minutes a new, separate log object (file) is started.** Each 10-minute window is its own object; closed windows are never rewritten.

## 2. Folder & Naming Layout

```
logs/
  <service>/                       # gateway | auth | core | billing | notify | admin-panel | portal | platform-admin
    YYYY/MM/DD/
      <service>-YYYYMMDD-HHmm.log  # window start, floored to 10 min, UTC
```

Example: entries between 14:20:00 and 14:29:59 UTC from the billing service go to
`logs/billing/2026/11/04/billing-20261104-1420.log`.

- Window boundaries: `:00, :10, :20, :30, :40, :50`. Bucket = `floor(minute / 10) * 10`.
- Filenames use **UTC** (unambiguous); each entry also stores a Dhaka-local time field for convenience.
- If a window has no entries, **no file is created**.
- A restart mid-window **appends** to that window's file (no overwrite).
- Optional separate streams (same layout, different prefix): `logs/<service>/audit-…` is NOT used — audit data goes to the `notify.audit_logs` table; app logs here must not be the audit source of truth.

## 3. Entry Format (JSON Lines, one object per line)

```json
{
  "ts": "2026-11-04T14:23:07.412Z",
  "ts_local": "2026-11-04T20:23:07.412+06:00",
  "level": "info",
  "service": "billing",
  "instance": "billing-7c9f",
  "env": "local",
  "version": "0.1.0",
  "event": "http.request.completed",
  "request_id": "0b9f…",
  "trace_id": "…",
  "span_id": "…",
  "tenant_id": "…",
  "user_id": "…",
  "msg": "POST /billing/payments 201",
  "http": { "method": "POST", "path": "/billing/payments", "status": 201, "duration_ms": 87 },
  "data": { }
}
```

Rules:
- Levels: `trace, debug, info, warn, error, fatal`. Local default `debug`; staging/prod `info`.
- `request_id` is created at the gateway (or accepted from the client), forwarded in HTTP headers, **copied into every event envelope** and into job metadata, so one request can be followed across all services' log files.
- `tenant_id`/`user_id` added automatically from request context (`@sc/tenancy`).
- Errors include `error: { name, message, code, stack }` (stack omitted in prod for client-caused 4xx).

## 4. What Is Logged (Life Cycle Coverage)

| Stage | Events (`event` field) |
|---|---|
| Process | `app.starting`, `app.config.loaded` (no secrets), `db.connected`, `broker.connected`, `migrations.applied`, `app.ready`, `app.shutdown.started/completed`, `uncaughtException`, `unhandledRejection` |
| HTTP | `http.request.received`, `http.request.completed` (status, duration), `http.request.failed`, `rate_limit.exceeded` |
| Auth | `auth.login.success/failure`, `auth.token.refreshed`, `auth.refresh.reuse_detected`, `auth.permission.denied` |
| Database | `db.query.slow` (> 200 ms), `db.transaction.failed`, `db.rls.context_missing` |
| Events | `event.published`, `event.consumed`, `event.duplicate_skipped`, `event.failed`, `event.dead_lettered` |
| Jobs | `job.queued`, `job.started`, `job.completed`, `job.failed`, `job.retry` |
| Business milestones | `enrollment.approved`, `invoice.generated`, `payment.completed`, `session.cancelled`, … (identifiers only) |
| Integrations | `sslcommerz.request/response/ipn.received/validated`, `sms.mock.sent`, `smtp.sent` (no card data) |
| Files | `file.uploaded`, `file.download.url_issued` |
| Frontends | Next.js server logs under `logs/<app>/…`; browser errors forwarded to the gateway `POST /client-logs` (rate-limited) and written under `logs/portal|admin-panel/…` |

## 5. Privacy & Security of Logs

- **Never log:** passwords, tokens, OTPs, refresh tokens, full card/wallet numbers, SSLCommerz store password, full request bodies of auth/payment endpoints.
- Central **redaction** list in `@sc/common` (keys such as `password`, `token`, `authorization`, `otp`, `card*`, `store_passwd`) → replaced with `"[REDACTED]"`.
- PII minimised: log ids, not names; phone numbers masked (`+88017****1234`).
- `logs/` is **git-ignored**, file permissions `0640`, and excluded from Docker images.
- Logs are operational; **audit trail is separate** (DB table, immutable, queryable).

## 6. Implementation Design

**Library:** `pino` inside `@sc/common` (`createLogger(service)`), with a custom destination stream **`TenMinuteFileStream`**.

`TenMinuteFileStream` behaviour:
1. On each write, compute bucket from the entry timestamp (UTC floor to 10 min).
2. Keep one open `fs.WriteStream` (append mode) for the current bucket; when the bucket changes, flush + close it and open the next file (create directories as needed).
3. Writes are buffered/async so request latency is not affected; flush on `SIGTERM`/exit.
4. If file writing fails, fall back to stdout and emit a `log.sink.failed` warning (logging must never crash the service).
5. Also writes to **stdout** (human-readable via `pino-pretty` locally) so `docker compose logs` still works.

**Services in Docker Compose:** mount `./logs:/app/logs` (bind mount) for every backend and frontend container; `LOG_DIR=/app/logs`, `LOG_LEVEL`, `LOG_WINDOW_MINUTES=10` env vars (window configurable, default 10).

**Correlation:** NestJS interceptor/middleware sets `request_id` via `AsyncLocalStorage`; outbox/event publisher and job queue copy it into envelopes; consumers restore it before handling.

## 7. "Each window is an object" — Object Storage Copy

Interpreting "object" also as an object-storage object: when a 10-minute window **closes** (first write of the next window, or a periodic sweeper), a small **log shipper** uploads the finished file to MinIO (S3-compatible):

- Bucket: `sc-logs` (local MinIO now; any S3/R2 later).
- Key = same relative path: `billing/2026/11/04/billing-20261104-1420.log` (optionally gzip → `.log.gz`).
- Uploaded files are immutable; the local copy is kept per retention policy.
- Shipper is a lightweight worker (`apps/log-shipper`, or a sidecar script) that scans `logs/`, uploads closed windows, records progress in a small state file/Redis so nothing is uploaded twice, and retries on failure.

If you only want local files, the shipper is optional and can be skipped.

## 8. Retention & Housekeeping

| Env | Local file retention | Object-storage retention |
|---|---|---|
| Local dev | 7 days (cleanup script/cron) | 14 days |
| Staging | 14 days | 30 days |
| Production | 14 days local | 90 days (lifecycle rule), 1 year for payment-related logs if required |

Cleanup is a scheduled task (`pnpm logs:clean`) deleting closed windows older than the retention.

## 9. Reading / Debugging

- `pnpm logs:tail <service>` — follows the current window file.
- `pnpm logs:trace <request_id>` — greps all services' files for one request id and prints a time-ordered timeline across services (uses `jq`).
- Errors per window: `jq 'select(.level=="error")' logs/core/2026/11/04/core-20261104-1420.log`.
- Later (not Phase 1): ship to Loki/Grafana; the JSON format and fields are already compatible.

## 10. Acceptance Criteria

1. Starting any service creates `logs/<service>/YYYY/MM/DD/…` and logs `app.starting` … `app.ready`.
2. At the 10-minute boundary the next entry lands in a **new file**; the previous file is closed and unchanged afterwards.
3. One user request produces entries with the same `request_id` in gateway, downstream service, and event consumer files.
4. Redaction test: payloads containing `password`/`token`/`otp` never appear in files.
5. Killing a container mid-window loses at most the in-memory buffer (≤ 1 s) and the restart appends to the same file.
6. Closed windows appear in MinIO bucket `sc-logs` within 1 minute of window close (if shipper is enabled).
7. Logging failure (disk full / permission) never breaks request handling.
8. Unit tests cover bucket calculation across hour/day/month boundaries.
