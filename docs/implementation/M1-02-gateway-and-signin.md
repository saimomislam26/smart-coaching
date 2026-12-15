# M1-02 — Gateway & Working Sign-in (task 1.6, login part of 1.12 / 1.13)

## Gateway (`services/gateway`, :4100) — `src/edge/`
Everything the browser calls goes to `http://localhost:4100/api/v1/...`.

| Feature | How |
|---|---|
| Routing | `auth/*` → Auth, `billing/*` → Billing, `notify/*` → Notify, everything else → Core (`config.ts → resolveRoute`). Body, query, cookies, `Set-Cookie` and status are passed through. |
| JWT check | Every route except login/refresh/password/invite/register needs a valid bearer token (verified against Auth's JWKS). Invalid → 401 **without** calling the service. Each service verifies again. |
| Rate limits | Per IP. General 300/min; strict 10/min on login, refresh, password, invite, register, payment initiate. `429` + `Retry-After`. In-memory for now (swap for Redis when running several gateway replicas). |
| CORS | Only origins in `CORS_ORIGINS` (website :3200, admin :3100), credentials allowed. |
| Request id | Created at the edge, forwarded as `x-request-id` (appears in every service's logs). |
| Errors | Upstream down → 502, timeout → 504 (problem+json). |
| `POST /api/v1/client-logs` | Browser error reports → gateway log files. |
Env: `AUTH_URL, CORE_URL, BILLING_URL, NOTIFY_URL` (in Docker they point to `host.docker.internal:<port>`), `CORS_ORIGINS`, `RATE_LIMIT_*`.
Tests: `test/edge.test.ts` (9 cases with fake upstreams) — routing, forged tokens never reach upstream, 429 then recovery, CORS allow/deny, 502.

## Frontend sign-in (both projects, separate copies)
- `lib/auth-client.ts`: `login`, `restoreSession` (uses the httpOnly refresh cookie), `logout`. Access token is kept **in memory only**.
- `components/login-form.tsx`: real form, friendly bn/en error messages, asks for a **center code** only if the phone/email exists in several centers.
- `components/auth-gate.tsx`: wraps protected pages; no session or wrong account type → redirect to `/login`.
- **Website** → student `/student`, teacher `/teacher`, guardian `/guardian` (staff are told to use the admin panel).
- **Admin panel** → platform `/platform`, center staff `/center` (with sign-out button).

## Try it (dev demo accounts — `SEED_DEMO_DATA=true`, dev only)
| Where | Account | Password |
|---|---|---|
| Website `:3200/login` | Student `01700000003`, Teacher `01700000002`, Guardian `01700000004` | `Demo12345` |
| Admin `:3100/login` | Center owner `01700000001` (or `owner@demo.local`) | `Demo12345` |
| Admin `:3100/login` | Platform admin `admin@smartcoaching.local` | `Admin12345` |

## Verified end-to-end through the gateway (Docker)
CORS preflight · login sets cookie · refresh by cookie · `/me` · 401 without token · wrong password → `INVALID_CREDENTIALS` · guardian sees only linked student id · owner/platform login · logout kills the token · burst of logins → 429 after 5.

## Not yet
Forgot-password / OTP (1.3), role & user management (1.4), session list (1.5), tenant registration (1.8), suspended-tenant block at the gateway (1.11), Redis-backed limiter.
