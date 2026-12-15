# M1-05 — Platform Admin: Approve / Suspend / Plan + Panel (tasks 1.11, 1.13)

Services: **Core** (`src/tenant/platform.*`), **Auth** (`src/admin/platform-users.*`), **admin-panel** (`/platform`).

## 1.11 Backend
Platform team only: the token must have `user_type = platform` **and** the permission. A center login (even an owner with every permission) is refused.

| Endpoint | Permission | What |
|---|---|---|
| `GET /platform/stats` | `platform.tenant.read` | totals by status / type / plan, new in 30 days |
| `GET /platform/tenants` | `platform.tenant.read` | all centers, pending first; filters `status,type,plan,q`, paging |
| `GET /platform/tenants/:id` | `platform.tenant.read` | details + usage (branches, feature flags) |
| `POST /platform/tenants/:id/approve · suspend · reactivate` | `platform.tenant.approve` | status change |
| `PUT /platform/tenants/:id/plan` | `platform.tenant.update` | trial / basic / standard / premium (+ optional expiry) |
| `GET/POST /auth/platform/users` | `platform.user.read / create` | list / invite platform staff (`platform_admin`, `support`) |

- Allowed transitions only: pending → **approve** → active; active → **suspend** → suspended; suspended → **reactivate** → active. Anything else → `422 INVALID_TRANSITION`.
- **Status change is a two-step change with undo:** Auth is updated first (it controls sign-in; suspending signs everyone out instantly), then Core (with a "still in the expected status" check). If Core fails, Auth is put back. If Auth fails, nothing changes.
- Events: `tenant.approved`, `tenant.suspended`, `tenant.reactivated`, `tenant.plan_changed` (go to billing).
- Support role = read-only (can list/see, cannot approve/suspend/change plans). A platform admin can't invite more powerful accounts than they are.
- Reading tenants across centers uses a small, code-controlled platform switch in the database session (`app.platform`); center data tables stay protected by row-level security (usage numbers are read inside that center's own context).

## 1.13 Platform panel (`http://localhost:3100/platform`)
- Real sidebar links with active highlight (`components/nav-link.tsx`, `shell.tsx`; layouts in `app/platform/layout.tsx`, `app/center/layout.tsx`).
- **Overview** — stat tiles + "waiting for approval" shortlist.
- **Centers** — search, status/type filters, paging, status badges.
- **Center detail** — info, features, **Approve / Suspend / Reactivate** (confirmation first), **plan** form.
- `apiFetch()` in `lib/auth-client.ts`: adds the token and silently refreshes the session once on 401.
- All text in Bangla and English; errors shown in plain language.

## Dev change
`TENANT_AUTO_APPROVE=false` in `services/core/.env`: a newly registered center is **pending** (owner gets `TENANT_PENDING` on sign-in) until approved. Set `true` locally to skip approval.

## Tests
Core `test/platform.test.ts` (11): access control (center owner with `*`, support read-only), list/filter/paging, detail, stats, approve/suspend/reactivate + events, invalid transitions, **Auth down → nothing changes**, **concurrent change → Auth reverted**, plans. Auth `test/platform-users.test.ts` (4). Totals: Auth 92, Core 73, Gateway 38.

## Verified in Docker through the gateway
register (pending) → owner login blocked → platform stats/list → approve → owner signs in → owner can't use platform API → suspend (token dead at once, login blocked) → reactivate → set plan → list platform staff. Panel pages `/platform`, `/platform/centers` return 200.

## Not yet
Screens for platform staff management, usage numbers (students/SMS), audit log, plan limits enforcement.
