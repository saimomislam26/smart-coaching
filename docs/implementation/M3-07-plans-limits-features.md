# M3-07 — Plan matrix: limits and included abilities (suggested prices, payment later)

Owner decision (2026-11-09): payment is built later; for now define what each plan includes and enforce it. The prices below are **suggestions** (BDT per period), the limits and abilities are enforced from this change on. Everything lives in `services/core/src/tenant/plans.ts`.

| | Free trial | Basic | Standard | Premium |
|---|---|---|---|---|
| Price | free, 14 days | ৳500 / 30 days | ৳1,500 / 30 days | ৳3,000 / 30 days |
| Active students (not deleted, not alumni) | 30 | 100 | 400 | unlimited |
| Teachers | 3 | 5 | 20 | unlimited |
| Open / running batches | 3 | 10 | 30 | unlimited |
| Branches | 2 | 1 | 3 | unlimited |
| Rows per import file | 100 | 500 | 5,000 | 10,000 |
| Parent / student / teacher logins | yes | yes | yes | yes |
| Waiting lists | yes | – | yes | yes |
| Bulk actions | yes | – | yes | yes |
| CSV export (students, teachers) | yes | – | yes | yes |
| Priority support | – | – | – | yes |

**Reasoning.** Trial = everything Standard has with small numbers, so an owner tries the real product. Basic = a solo tutor or small center with the whole core (enrollment with approval, import, logins) but no growth tools. Standard = a growing center: bigger numbers + waiting lists, bulk actions, export, up to 3 branches. Premium = no numbers to hit + priority support. Import is allowed on every plan (it is the biggest onboarding blocker); only the file size differs. Everyday work (adding people, enrolling, viewing) is never gated by an ability.

## Enforcement (`plan-guard.ts`)
- `assertRoom` — students, teachers, branches, checked where they are created (including every row of an import; rows past the limit become row errors with the plan message). Open batches keep their own check (always on). `max_import_rows` is checked at upload.
- `assertFeature` — `portal_logins` (guardian/teacher/student invites), `waiting_list` (adding to a list), `bulk_actions`, `export_csv` (both exports). The message names the cheapest plan that has it.
- Errors: `403 PLAN_LIMIT_REACHED` / `403 PLAN_FEATURE_UNAVAILABLE` with the readable sentence also in `errors[0].message`.
- A plan change by the platform team applies at once. `PLAN_LIMITS_ENFORCED=false` (development/test only; the general Core test suites run with it, `plan-limits.test.ts` turns it on) disables the new limits; production always enforces.
- The demo center is now on Premium so development is never blocked.

## API and screens
`GET /plans` (public) now also lists `limits` and `features`; new `GET /plan` (plan + limits + usage + abilities of this center). Admin overview: the plan card shows price, end date, a usage bar per number (amber from 80%, red at the limit) and ✓ / — for each ability. Sign-up wizard: each plan shows its numbers and ability chips. Bangla + English.

## Tests
Core `plan-limits.test.ts` (12): catalog shape, usage, student limit (alumni/deleted free seats, upgrade lifts), teachers and branches, premium unlimited, batches, Basic gating of export/bulk/waiting list with the "available from Standard" message, invites gate, upgrade opens at once, import row limit, import stopping mid-file with row errors, the dev switch. Browser: `plan-limits.mjs` 10 checks (plan card, usage, gated export message, platform upgrade, export works), `register-wizard.mjs` 23 (plan details). Core total 209.

## Not here yet
Staff-login numbers per plan (Auth would need the plan), plan entries for attendance / fees / reports / SMS credits (added when those modules exist), real payment.
