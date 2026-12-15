# M1-08 — Auth Row-Level Security + Security Tests (task 1.15, hardening after 1.14)

Service: **Auth** (`migrations/0003_rls.sql`, `src/db-schema.ts`, all services refactored, `test/security.test.ts`, `test/isolation.test.ts`, `test/fx.ts`).

## Part 1 — Row-Level Security in Auth
Before: tenant isolation in Auth relied on `WHERE tenant_id = …` in every query. Now the database enforces it too.
- **Tables protected:** users, user_roles, sessions, login_history, otp_codes, guardian_links, tenant_status, roles, role_permissions (all `ENABLE` + `FORCE`; the service connects as non-superuser `auth_app`). `permissions` is the global catalog and stays open.
- **Three scopes** (transaction-local settings, in `src/db-schema.ts`):
  - **`withClaims`** — signed-in caller. Center user → `app.tenant_id` (that center only). Platform user → `app.platform` (rows with no center only, i.e. platform users). A center-less non-platform token gets no scope.
  - **`withSystem`** — narrow, explicit cross-center flows that run *before* anyone is signed in or are internal: login, refresh, forgot/reset/accept-invite, internal provisioning/rollback/status, role seeding, first-admin/demo seeding.
  - **no scope** — sees nothing (fails closed). Plain `pool.query` outside a scope returns no rows.
- **Roles:** a center reads/writes only its own roles; the tenant-level system templates are **read-only** to centers (cannot be updated, deleted or inserted into); platform roles are invisible. `role_permissions` follows its role.
- Every service method was moved into a scope: admin/sessions/platform-users/password-change use `withClaims`; login, refresh, OTP flows, provisioning, seeding use `withSystem`. `logout`/`logoutAll` now take the caller's claims (also restricted to the caller's own user). No endpoint, request or response changed → API docs unchanged.
- **Tests:** the app under test uses `auth_app` (RLS on); a new `test/fx.ts` fixture pool connects as the DB superuser (bypasses RLS) only to plant/inspect data. The Auth isolation suite gained database-level tests: every tenant table (found automatically) has RLS + policy; no-scope sees nothing; B's raw unfiltered queries never see A; B can't insert/update/delete A's rows; templates readable but immutable; platform scope sees only center-less rows.
- **Proven defence in depth:** re-running the earlier mutation (remove `tenant_id` from the Auth user lookup) no longer leaks — the database returns nothing.
- **Verified on the real stack:** migration applied to the real `public` schema; sign-in, users list, `/auth/me`, sessions, logout, platform sign-in and center registration (Auth provisioning saga) all work through the gateway after rebuilding the `sc-auth-app` container. (Note: applying 0003 to a dev DB makes an *old* Auth container fail closed — rebuild it with `scripts/up.sh`.)

## Part 2 — Auth security tests (task 1.15) — `test/security.test.ts` (32 tests)
**Brute force & credential attacks:** all spellings of a phone/email share one lockout counter; lockout is per account (same phone in another center and neighbours unaffected); hammering a locked account doesn't extend the lock and it expires; unknown vs wrong password vs unknown email look identical; credential stuffing over many unknown accounts → clean 401s, all logged; SQL-injection strings, huge inputs and 100 000-char passwords → 4xx quickly; a reset code is bound to one account and one purpose (can't reset someone else, can't be used as an invite code); weak passwords refused; guessing refresh secrets doesn't kill the real session.
**Token tampering:** edited payload (other center / super admin / other user) with the original signature; `alg: none` variants; HS256-with-public-key confusion; attacker RSA key (copying kid/issuer, unknown kid, no kid); expired and wrong-issuer tokens; malformed `Authorization` headers and token-in-URL/cookie tricks; tampered/truncated/swapped/random refresh tokens; old sessions die at once after logout, admin suspension, password reset, password change; login body can't steer identity or inject claims; refresh cookie flags; no secrets (hashes) in any response.
**Privilege escalation:** a center admin can't change roles (own or others) or create roles; can't invite an owner (but can a peer); a delegated role-manager can't create/edit/assign/self-assign beyond what they hold (incl. wildcards); tenant roles can't carry `*`/`platform.*`; system roles immutable, platform roles invisible/unassignable; mass-assignment (tenant_id, user_type, status, password_hash…) ignored; inviting an existing phone can't hijack it; student/guardian/teacher/invited accounts get 403 on every admin endpoint; platform accounts ⟂ centers in both directions (even `*` can't act in a center; support can't create platform users; platform admin can't mint super_admin); permission changes reach new/refreshed tokens; last owner can't be suspended/demoted.
**Proven to bite:** removing the privilege check on role assignment → 2 tests fail; raising the lockout threshold → 3 tests fail. (Removing the RS256-only restriction changes nothing because the `jose` library independently refuses an HS256/`none` token against an RSA key — a second layer, not a test gap.)
**No vulnerability was found**, so no production logic changed beyond the RLS work above.

## Known / accepted limits (documented, not hidden)
- An access token stays valid until it expires (≤ 15 min) on routes that don't check the session (only `/auth/me` and refresh do). Revocation is immediate for refresh and `/me`; permissions/roles reach new tokens at the next login/refresh.
- Request-rate limiting (429) lives in the gateway (covered by gateway tests), not Auth; Auth's own brake is the per-account lockout and OTP attempt/hour limits.
- `outbox` carries OTP codes for the notify service and has no RLS (server-side queue, same as in Core) — delivery should be internal-only.

Totals: Auth **141 tests passing** (was 102).
