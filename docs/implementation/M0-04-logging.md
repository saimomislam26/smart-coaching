# M0-04 — Logging (task 0.11)

## What you get
Every service writes JSON log lines to its **own** `services/<service>/logs/<service>/YYYY/MM/DD/<service>-YYYYMMDD-HHmm.log`.
A **new file starts every 10 minutes** (:00 :10 :20 …, UTC); finished files are never touched again; empty windows create no file. Full design: `docs/07-LOGGING-SPECIFICATION.md`.

## How it was built (in each service's `src/lib/logging`)
- `window.ts` – floors a time to the 10-minute window and builds the path.
- `ten-minute-file-stream.ts` – the pino destination: keeps one file open, switches when the window changes, appends after restarts, never throws (falls back to stderr).
- `redact.ts` – replaces `password/token/otp/card…` values with `[REDACTED]`; masks phones (`+88017****5678`).
- `logger.ts` – pino with `ts` (UTC) + `ts_local` (Dhaka), service name, and **request_id / tenant_id / user_id** taken automatically from the request context. Writes to file + stdout.
- The request middleware assigns/accepts `x-request-id`, and logs `http.request.received/completed`. Events and jobs carry the same id.

## Try it
```bash
node scripts/logs-tail.mjs core            # (repo root) follow a service's current file
node scripts/logs-trace.mjs <request_id>   # (repo root) one request across all services' logs
node scripts/logs-clean.mjs 7              # (repo root) delete files older than 7 days
# inside a service: pnpm logs:tail | logs:trace <id> | logs:clean
```
Example: an unsigned call to billing's internal API, then `node scripts/logs-trace.mjs <request_id>` shows its timeline.

## Verified by tests
Window maths across hour/day/month/year; rollover creates a new file and leaves the old one unchanged; append after restart; unwritable folder doesn't crash; redaction; debug lines respected by level (a real bug found and fixed: pino's multistream dropped debug lines).

## Not done yet
- Shipping closed files to MinIO (0.11b) – waiting for MinIO.
- Cross-service id propagation through the gateway – comes with gateway routing (task 1.6).
