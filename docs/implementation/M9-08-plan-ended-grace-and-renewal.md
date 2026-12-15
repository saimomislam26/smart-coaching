# M9-08 — Plan ended: grace period and owner-only renewal

**What changed**
- **Grace period, owned by the platform team.** New table `platform_settings` (core migration `0022_plan_grace.sql`, key `plan_grace_days`, default 3, range 0–60) and `GET/PUT /platform/settings`. The expiry job now suspends a center only when `plan_expires_at + grace days` has passed. A card on the platform *Plans* page edits it.
- **One notice on the end day.** `tenants.plan_grace_notice_sent_at` guards a single `tenant.plan_grace` event (email + bell via Notify, en/bn) when the plan ends and grace > 0. It is reset on renewal, reactivation and plan changes. The "ends soon" / "ended" emails now say the owner can still sign in to renew.
- **Owner-only renewal session.** Auth migration `0007_tenant_suspended_reason.sql` stores why a center is suspended. For `plan_expired`, the owner can sign in and gets a token with `lapsed: true` and only profile permissions; non-owners get `403 TENANT_PLAN_ENDED` (manual suspensions still `TENANT_SUSPENDED`). The gateway lets a lapsed token call only `/auth/*`, `GET /plan`, `GET /plan/payments`, `POST /plan/payments/initiate`, `GET /plans` (`lapsedMayCall`); anything else is `403 PLAN_ENDED`.
- **Screens.** Admin panel: full-page "Your plan has ended" page with Renew (SSLCommerz) and Sign out; after paying it refreshes the session until the lock clears. Amber grace banner for the owner. Login/portal show the clearer `TENANT_PLAN_ENDED` message (en/bn).

**API docs** updated in `docs/api/endpoints.mjs` and regenerated (`node scripts/gen-api-docs.mjs`): login errors/`lapsed`, `GET /plan` grace fields, `GET/PUT /platform/settings`.

**Deploying:** run the new migrations (auth 0007, core 0022) before the new code.

**Known limits:** a person in several centers whose lapsed center isn't offered in the chooser must sign in with the center code; no data export on the plan-ended page.

**Tests:** auth identity (lapsed owner / non-owner / manual / cleared), core grace job + notice-once + settings validation/permission, gateway `lapsedMayCall`, notify grace email. Verified in the browser: grace banner → suspension → owner renewal page → teacher blocked.
