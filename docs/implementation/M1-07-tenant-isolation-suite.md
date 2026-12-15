# M1-07 — Tenant-Isolation Test Suite v1 (task 1.14)

Files: `services/core/test/isolation.test.ts`, `services/auth/test/isolation.test.ts`; CI step in `.github/workflows/ci.yml`; script `pnpm test:isolation` in both services.

## What it does
It **discovers every route of the service from the live Nest module graph** (no hand-kept list), creates two centers (A and B, each with real data), then attacks every route as B using A's real ids:
- no token → 401; platform routes with a center token → 403; center routes with a platform (center-less) token → refused;
- every `:id` route called by B with A's id must be refused (never 2xx); routes whose *body* points at A's data (e.g. B planting a holiday in A's branch, B granting A's custom role) must be refused;
- no response may contain any of A's markers (ids, names, phones, file keys); no 5xx;
- A's rows are snapshotted before and after the whole attack run and must be **byte-identical**;
- a control test proves the same calls succeed for A (so the attacks aren't failing for the wrong reason).
Core and Auth both check **at database level, for every table that has `tenant_id`**: RLS enabled + forced + a policy exists; B's context sees none of A's rows and cannot insert as A.

## Guard rails for future work
- A new **public** route fails the suite until added to `PUBLIC_ALLOWED` (a reviewed list).
- A new **writing** route fails until it has a body fixture in `BODIES`; a new `:param` fails until `paramFor()` knows which of A's ids to use. So endpoints can't silently skip the check.
- Auth keeps small reviewed lists: `SELF` (only act on the caller's own account), `GLOBAL` (permission catalog).
- Sanity tests fail if the scanner finds almost no routes.

## Proven to bite
Mutation-checked both ways, then reverted: removing forced RLS on Core `holidays` → 4 failures (B reads/deletes A's holiday); removing the tenant filter in Auth `userInTenant` → B can read, edit and suspend A's users and the suite fails.

## Finding → resolved
Auth did not use Postgres RLS (only `WHERE tenant_id` in code). **Fixed in M1-08**: Auth now has row-level security on every tenant table, and the Auth isolation suite also checks it at database level (re-running the "remove the tenant filter" mutation now still passes, because the database refuses the rows).

## Scope
v1 = Core (31 routes) and Auth. Billing/notify have no business endpoints yet; **when they get some, add the same file** (copy Core's, adjust fixtures) and set `isolation: true` for them in CI. Gateway holds no tenant data.
Totals: Core 91 tests, Auth 102 tests passing. (Not yet run on GitHub — CI file is still unverified, see task 0.10.)
