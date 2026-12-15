# M9-05 — Platform business dashboard

The platform owner's overview used to show four counters. It is now a full dashboard (admin panel `/platform`).

**API:** `GET /platform/analytics?months=3..24` (platform team only) — documented in `docs/api/endpoints.mjs` (API.md and the Postman collection regenerated).

**What it shows:** revenue (30 days vs the 30 before, by month, by plan, payment channel and card / wallet, payment outcomes), estimated monthly recurring value, paying vs trial centers and average per paying center, growth (centers over time, new per month), the mix (plan, status, type, district, business model, center size), usage (students, teachers, open batches, classes and attendance rate over 30 days), the largest centers, plans ending soon and recent payments. Every chart has a table view and a hover / focus tooltip; light and dark colours come from one validated palette (`--v1…--v8` in `globals.css`).

**How it is computed:** money and centers come from `tenants` / `plan_payments` (readable by the platform). Usage lives behind each center's row-level security, so it is counted center by center and the answer is cached for 60 seconds. Adding a platform-read policy to the usage tables was rejected on purpose: an extra OR-ed policy stops the tenant index being used on every center query (see M9-04).

**Known limit:** the per-center loop is fine for hundreds of centers; for thousands, replace it with a nightly roll-up table (listed in `docs/MVP1-GAPS.md`).

**Not included (other services' data):** sign-in activity (auth), SMS / email volume (notify), and what centers collect from their own students (billing). Revenue here is what centers pay the platform.
