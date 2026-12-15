# M1-04 — Tenant Config & Center Registration (tasks 1.7, 1.8, 1.9)

Services: **Core** (`src/tenant/*`, migration `0001_tenant_config.sql`), **Auth** (internal provisioning), **Gateway** (public route), **web-app** (`/register`).

## 1.7 Core: tenant & configuration
- Tables: `tenants, branches, tenant_settings, operating_days, holidays, academic_sessions` — all with **Row-Level Security** (a center sees only its rows; `tenants` also has a platform bypass used only by code we control, e.g. slug check).
- Endpoints (see `docs/api/API.md` groups 7–9): `GET/PATCH /tenant`, branches CRUD (soft delete), `/settings` (+ per-key GET/PUT), `/operating-days`, `/holidays`, `/academic-sessions` (+ `set-current`).
- **Settings** are validated by JSON schema (`ajv`, `src/tenant/settings-schemas.ts`); unknown keys → 404; invalid → 422 with field list; each save bumps `version`, supports optimistic concurrency (`version` in body → 409 on mismatch) and emits `settings.updated`. Enrollment approval is forced `true` (product decision).
- Rules: main branch can't be deleted/deactivated; extra branches need the `multi_branch` feature flag; exactly one current academic session; Friday closed by default; holidays/hours can be center-wide or per branch.
- Permissions used: `tenant.profile.*`, `tenant.branch.*`, `tenant.settings.*`, `tenant.calendar.*`, `academic.session.*`. Platform users (no center) get `TENANT_ONLY`.

## 1.8 Registration saga
`POST /tenants/register` (public, strict rate limit at the gateway):
1. Core validates, checks the slug, generates the tenant id.
2. **Auth** (internal signed API `POST /internal/auth/tenants`) — one transaction: tenant status row, the tenant's **own copies of all tenant-level roles**, the **owner login** (+ owner role). Idempotent by tenant id; slug conflict → 409.
3. Core — one transaction: tenant, main branch, default settings, operating days, current session, `tenant.created` event (outbox → billing).
4. If step 3 fails, Core calls `DELETE /internal/auth/tenants/:id` to undo step 2 (refused if the tenant already has real sign-ins). If step 2 fails, nothing exists to clean.
Status: `active` when `TENANT_AUTO_APPROVE=true` (dev), otherwise `pending` → login says `TENANT_PENDING` until a platform admin approves (task 1.11 uses Auth's `POST /internal/auth/tenants/:id/status`, already built).
- Core errors from Auth (4xx) are passed through unchanged (`InternalClient` update, copied to every service).

## 1.9 Variants & feature flags
`features.flags` is computed at registration: **solo tutor** → no multi-branch, no exams; business models switch `multi_branch`, `online_classes`, `batches`, `subject_based_fees`. The UI reads these flags.

## Website
New `/register` page (bn/en): center vs solo tutor, name, optional center code, business models, owner details → shows the center code and a link to the admin panel (or "waiting for approval"). Home-page buttons now point to it.

## Dev data
`SEED_DEMO_DATA=true` makes both Auth and Core create the matching **Demo Coaching Center** (`demo-center`), so the demo owner can use all tenant endpoints.

## Tests
Core `test/tenant.test.ts` (18): registration + defaults + event, pending policy, solo vs center flags, slug/validation, **both saga failure paths**, profile/permissions, branch rules, settings validation/versioning/events, calendar, sessions, tenant isolation (API + database level). Auth `test/provision.test.ts` (6): signed internal API, role copies, idempotency, slug conflict, pending/suspend, rollback. Totals: Auth 88, Core 62, Gateway 38.

## Verified in Docker through the gateway
Register → sign in as the new owner → profile, branches (+ extra branch with multi_branch), 9 own roles, settings (valid 200 / invalid 422), holiday, current session, duplicate slug 409, `tenant.created` delivered to billing.

## Not yet
1.10 file upload (logo/banner), 1.11 platform-admin API (list/approve/suspend), 1.12/1.13 admin UI screens, 1.14 isolation suite in CI.
