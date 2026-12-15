# MVP 1 — what is still open (check this list after development)

Kept by Claude at the owner's request (2026-12-10). Source of truth for task status is `docs/06-PHASE1-TASK-PLAN.md`; this page is the short "what do I still have to check or decide" list. Tick or move a line when it is done. Status words: **gap** = built but something is missing, **todo** = not started, **decision** = needs the owner.

## A. Built, but a piece is missing (gaps)
- [ ] **Stored PDF invoices and receipts** (6.12): today they open as a print page / Save-as-PDF; no server-made, stored PDF.
- [ ] **Proration for students who join mid-month** (6.16): deferred to the next MVP by the owner.
- [ ] **"Guardian can view fees" switch** (6.13): scope is enforced, but there is no per-guardian switch.
- [ ] **Ledger property tests** (6.7): debits = credits is tested by cases, not by generated property tests.
- [ ] **Refund approval by a second person, per center setting** (6.11).
- [ ] **Partial refund of a combined (group) payment as one amount** (M6-12 note).
- [ ] **Online payment (M7):** IP-source check on the SSLCommerz callback (7.3); status polling on the payment page (7.4); no online-pay button at the counter (7.5, by owner decision student-side online payment is hidden).
- [ ] **Real SSLCommerz sandbox run** (7.6, 0.15): everything so far was tested against a stand-in because the dev machine had no internet. Run sign-up → pay → callback → activation, plus fail, cancel, duplicate and delayed callbacks, as soon as internet is available.
- [ ] **Unpaid sign-ups** stay "pending" forever: needs a clean-up job (auth + core must remove together).
- [ ] **Suspended centers cannot pay from a public link**; **no upgrade-by-payment screen**.
- [ ] **Teachers paying the platform online**: no individual-teacher account type exists (only centers sign up and pay).
- [ ] **Notifications (M5, 5.1–5.5, 5.10):** works, but still to finish: mock SMS provider, retry queue / dead-letter for failed sends, SMS usage metering and plan limit, end-to-end run of all flows.
- [ ] **Attendance (M4, 4.13–4.16):** Excel/PDF export of reports, a few teacher/student screen items, load test of 500 students scanning in 5 minutes.
- [ ] **CI** (0.10): workflow written, never run on GitHub; the CI database-permission problem is not fixed.
- [ ] Log shipping to MinIO (0.11b), tracing + Sentry (0.11c), wireframes (0.14).

## B. Not started (being built in this order)
- [x] 8.6 Role-based homes for center staff (accounts, academic coordinator) — done, M8-03.
- [x] 8.3 One dashboard call that still shows what it can when a service is down — done, M8-04.
- [ ] 8.1 Dashboard queries with a measured speed target (< 500 ms p95 with 20k students): the call exists; the 20k-student measurement belongs with the load tests (9.3).
- [x] 8.4 Financial reports: revenue by batch / subject, cash summary, refunds, discounts; Excel/PDF export with permission + audit — done, M8-05. (A per-student ledger statement is not a separate report; the invoice and receipt pages cover it.)
- [ ] 8.7 Accessibility pass: scripted checks (`scripts/e2e/a11y.mjs`) pass on login, home, students, billing, attendance, schedule and the public pages, desktop and phone (M8-07). **Still to do:** a real Lighthouse run (needs internet / the Lighthouse tool) for the ≥ 90 score, colour-contrast check, a screen-reader walk-through of the main flows.
- [x] 8.8 Install as an app (PWA) and offline attendance drafts that sync later — done, M8-06 (admin panel; the student/guardian website is not installable yet).
- [x] 9.2 Tenant-isolation suite for every endpoint — done, M9-01 (core, auth, billing discover their routes automatically; notify has per-controller tests; it runs in CI once CI is turned on, see A).
- [ ] 9.5 Privacy basics: guardian consent text, student data export / delete request, retention notes.
- [ ] 9.8 API docs as one OpenAPI file + contract tests.

## C. Before a pilot (M9, needs people or infrastructure, not just code)
- [ ] 9.1 Security review (OWASP ASVS L2, dependency + secret scans, headers/CORS, upload abuse).
- [ ] 9.3 Load tests (attendance burst, invoice generation, dashboard, login).
- [ ] 9.4 Backup and restore drill.
- [ ] 9.6 Bangla wording + PDF QA.
- [x] 9.7 User guide and short videos — done: `docs/user-guide/` (9 chapters + 9 subtitled videos) and `scripts/seed-showcase.mjs` demo center. Open: Bangla-language videos, voice-over, shorter cuts per feature.
- [ ] 9.9 Hosting decision, deploy scripts, staging with TLS.
- [ ] 9.10 Pilot with 3–5 centers; feedback log.

## C2. Paging and scale — still open after M9-03
- [x] ~~Batch roster and waiting list paging~~ — done in M9-04 (10 / 5 a page, search, true queue position).
- [x] ~~Billing reports (dues, collections) paging and download~~ — done in M9-04 (paged on screen with totals in the database; CSV read 1 000 rows at a time, up to 100 000).
- [x] ~~Teacher / batch drop-downs~~ — done in M9-04 for the schedule, enrollments, people, one-off bills, attendance report, bulk, fee assignment and audit actor (type-to-search, first 20 from the server). Also done: class / group pickers and a 12-at-a-time subject list in the batch form, fee-plan rule targets, batch names in the "fees that follow a batch" list.
- [x] ~~Append-only logs keyset paging~~ — done in M9-04 for the audit trail, delivery log and payments (cursor, no total, any depth). Sign-in history (`/auth/login-history`) also has cursor paging now. The sessions lists now show only each person's latest 3. **Still open:** the Users list uses capped page paging.
- [x] ~~Invoice list search at 1 million invoices~~ — measured; the query was reshaped (≈0.3 s, was up to 4 s). **New finding (owner/DBA decision):** with row security on, Postgres does not use the trigram indexes (see M9-04 follow-up) — searches read the whole centre's rows (50-140 ms at 200 000 students). Decide whether to keep the trigram indexes (insurance, write cost) or drop them.
- [ ] Measure with 1 million rows and read the query plans — **done in M9-04 for students (500 000) and the audit trail (1 500 000)**, all queries ≤ 10 ms; invoices and payments measured at 1 000 000 too (all ≤ 4 ms except the open-balance total, 110 ms). Attendance (1.25 M marks) also measured: every screen ≤ 18 ms. **Delivery log at 1.3 M:** list queries took 200-370 ms because the clean-up job's read policy is OR-ed with the centre policy and blocks the index (0.1 ms without it). Fix = a separate database role for the clean-up (deployment change) — see the item below.
- [ ] Delivery-log clean-up role: give the daily purge its own database role so the delivery-log list can use its index at very large sizes (needs a deployment/database change; see M9-04 follow-up).

## D. Decisions waiting for the owner
- [ ] Which SMS provider (real SMS cannot work until chosen).
- [ ] Hosting choice for the pilot.
- [ ] When to supply the live SSLCommerz store (the current one is sandbox).

- [ ] **Platform dashboard roll-up:** usage numbers are counted center by center (cached 60 s). Fine for hundreds of centers; for thousands add a nightly roll-up table. Also not yet on the dashboard: sign-in activity (auth) and message volume (notify).
