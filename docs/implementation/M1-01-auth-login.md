# M1-01 — Auth Service: Identity, RBAC Seed, Login & Sessions (tasks 1.1, 1.2)

Service: `services/auth` (port 4101, own DB `auth`). Code lives in `src/identity`, `src/rbac`, `src/security`.

## 1.1 Database + seeds
- `migrations/0001_identity.sql`: `users, permissions, roles, role_permissions, user_roles, sessions, login_history, otp_codes, guardian_links, tenant_status`.
- Small changes from doc 04 (simpler, same intent):
  - `role_permissions.permission_key` is plain text, so roles can hold wildcards (`fees.*`, `*`).
  - `sessions` is one row per login; the refresh token rotates **in place** and the previous hash is kept (`prev_refresh_token_hash`) to detect theft.
  - `tenant_status.slug` lets users sign in by center name.
- `src/rbac/catalog.ts` = permission catalog (`module.resource.action`) + 12 system roles. `seed.ts` upserts them on **every start** (idempotent).
- Dev only: `SEED_PLATFORM_ADMIN_EMAIL/PASSWORD` in `.env` creates the first platform super admin (`admin@smartcoaching.local` / `Admin12345`).

## 1.2 Endpoints
| Endpoint | What it does |
|---|---|
| `POST /auth/login` | `{identifier, password, tenant_id?|tenant_slug?}` → access token (15 min, RS256) + `sc_refresh` httpOnly cookie. Phone formats are normalised; email is case-insensitive. |
| `POST /auth/refresh` | Cookie or `{refresh_token}`. Rotates the token. |
| `POST /auth/logout`, `/auth/logout-all` | Revoke this / all sessions (immediate — `/auth/me` checks the session). |
| `GET /auth/me` | Profile, roles, permissions, branch scope, linked students (fresh from DB). |
| `GET /.well-known/jwks.json` | Public key for the gateway / other services. |

## Security rules implemented
- **argon2id** passwords (`@node-rs/argon2`); weak passwords rejected (min 8, letters+digits).
- Unknown user and wrong password return the **same** error and similar timing.
- **Lockout:** 5 wrong passwords → locked 15 min (HTTP 423), even for the right password.
- **Refresh reuse detection:** replaying an already-rotated refresh token revokes the session — the thief *and* the real user must sign in again.
- Suspended tenant or inactive user cannot sign in. Same phone in two centers → `409 TENANT_REQUIRED` until a tenant is chosen.
- Every attempt is written to `login_history`.
- JWT claims: `sub, tenant_id, user_type, roles[], perms[], branch_ids[], linked_student_ids[] (guardians), profile_ref_id, sid`. (Permissions are listed in the token directly; wildcard grants keep it small.)
- Signing key: `JWT_PRIVATE_KEY_PEM` env, or a git-ignored dev key in `.keys/`.

## Tests (`test/identity.test.ts`, 15 cases, HTTP-level)
Seed idempotent · login claims & cookie · email/slug/phone formats · generic errors · lockout · guardian linked ids · multi-tenant identifier · suspended tenant · login history · refresh rotation · **stolen-token scenario** · cookie refresh · logout/logout-all · tampered & foreign-signed tokens · JWKS has no private key.

## Side fixes made on the way
- Health routes are `@Public` (the global auth guard would otherwise block `/health`, `/ready`) — patched in all services.
- Library tests for outbox/migrations now use a throw-away schema instead of wiping `public` in the dev DB; app DB role gets `CREATE` on its own database.

## Next
1.3 password reset/OTP · 1.4 role CRUD + permission cache · 1.5 session list · 1.6 gateway routing · login screens in both frontends.
