# Phase 1 (MVP) — Step-by-Step Task Plan

Status: Draft v1 · Date: 2026-11-04
Related: `03-PHASE1-FEATURES-AND-SERVICES.md`, `04-ER-DIAGRAM-AND-DB-SCHEMA.md`, `05-API-SPECIFICATION.md`

---

## 0. How to Read This Plan

> **Frontend decision (2026-11-04): two separate projects** — `frontends/admin-panel` (Client Admin Panel for center staff + Platform area for our staff, separate logins/permissions; formerly S0a + S0c) and `frontends/web-app` (main web app: public site + Student/Teacher/Guardian portals; formerly S0b). Each has its own dependencies, Dockerfile and `.env`, and talks only to the gateway. Wherever this plan says S0a/S0c read *admin-panel*, S0b read *web-app*.
>
> **Architecture decision (2026-11-04): every service is fully independent** — own folder, dependencies, database, Redis, logs and Docker setup. No shared packages. Services call each other only through signed `/internal` HTTP APIs; events are signed HTTP deliveries from each service's own outbox (RabbitMQ dropped). Common plumbing is copied into each service by `scaffold/create-service.mjs` and then owned by that service.

- **Checkboxes:** `[ ]` = not done, `[x]` = implemented and verified. Each finished task also has a short how-it-was-built note in `docs/implementation/`.

- Work is split into **milestones (M0–M9)**, each made of **tasks** with an ID, dependency, and acceptance criteria ("done when").
- Estimates are in **ideal dev-days (d)** for one developer. Calendar time depends on team size (see §11). Estimates are ±30% and should be re-baselined after M1.
- Tags: **[BE]** backend, **[FE]** frontend, **[DO]** DevOps/infra, **[QA]**, **[DS]** design/product.
- Frontends: **S0a** Client Admin Panel · **S0b** User Portal · **S0c** Platform Admin Panel.
- Backend: **S1** Gateway/BFF · **S5** Auth · **S2** Core · **S3** Billing · **S4** Notify/Audit.
- Each milestone ends with a **demo + tenant-isolation test run + merged to main**. Nothing carries over "almost done".

### Milestone overview

| # | Milestone | Outcome | Est. (dev-days) |
|---|---|---|---|
| M0 | Foundation | Repo, local stack, CI, shared libs, logging, design system | 31 |
| M1 | Auth + Tenant | Register center, login, roles, branches, settings, platform panel basics | 40 |
| M2 | Academic Structure | Classes, subjects, batches, classrooms | 22 |
| M3 | People & Enrollment | Students, guardians (+login), teachers, enrollment approval, import | 45 |
| M4 | Scheduling & Attendance | Timetable with conflict detection, manual + QR attendance | 40 |
| M5 | Notifications & Audit | Event pipeline, mock SMS, in-app, templates, audit viewer | 25 |
| M6 | Billing Core | Fee plans, discounts, invoices, manual payments, ledger, receipts | 55 |
| M7 | SSLCommerz Online Payments | Pay online, IPN, validation, reconciliation | 20 |
| M8 | Dashboards, Reports & Portal | Owner/teacher/student/guardian views, exports | 35 |
| M9 | Hardening & Pilot Release | Security, load, Bangla PDFs, docs, pilot onboarding | 30 |
| | **Total** | | **~337 dev-days** |

---

## M0 — Foundation (Weeks 1–3)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 0.1 | Confirm decisions in docs 01–03; freeze P1 scope; create backlog in a tracker | DS | – | 2 | Backlog with every task below imported |
| [x] 0.2 | **Independent services layout (revised)**: `services/<name>/` each with own `package.json`, deps, lockfile, tsconfig, `.env`, Dockerfile, logs; NO shared packages/workspaces; `scaffold/create-service.mjs` copies the starter `src/lib` into a new service | DO | 0.1 | 3 | Each service installs, builds and tests alone |
| [x] 0.3 | **Per-service infrastructure (revised)**: each service has its own `docker-compose.yml` with its OWN Postgres (+ own Redis; Mailpit for notify); `scripts/infra.sh` starts all. No shared DB, no shared broker, no shared Redis | DO | 0.2 | 3 | `docker compose up -d` inside any service brings up only that service's infra, healthy |
| [x] 0.4 | **Per-service DB bootstrap (revised)**: each DB has its own non-superuser app role (NOBYPASSRLS) created by `db/init/01-roles.sql`; extensions; RLS helper | DO/BE | 0.3 | 2 | Role can't bypass RLS (test) |
| [x] 0.5 | **Tenancy module** (`src/lib/tenancy.ts`, per-service copy): request-scoped tenant context, `SET LOCAL app.tenant_id`, RLS helper + tests | BE | 0.4 | 4 | Cross-tenant read/write tests fail as expected |
| [x] 0.6 | **Events over internal HTTP (revised, no shared broker)**: per-service outbox + `outbox_deliveries`; relay fans out to subscribers' signed `POST /internal/events`; retry/backoff/dead status; idempotent receiver (`processed_events`) | BE | 0.3 | 5 | Event written in a tx is delivered once, signed; retries; dead after max attempts; duplicates ignored |
| [x] 0.7 | **Auth module** (`src/lib/auth`, per-service copy): JWT verify (JWKS/public key), `@RequirePermission`, scope helpers (branch/own/guardian), guards. **Plus internal API security** (`src/lib/internal`): HMAC-signed service-to-service requests, `InternalAuthGuard`, `InternalClient` | BE | 0.5 | 4 | Unit tests incl. tamper/replay/impersonation |
| [x] 0.8 | **Common module** (`src/lib`, per-service copy): RFC 7807 errors, pagination, validation, BD phone, money, logger + request-id | BE | 0.2 | 3 | Tests pass in every service |
| [x] 0.9 | **Service template (revised)**: 5 independent NestJS services (gateway 4100, auth 4101, core 4102, billing 4103, notify 4104) each with health/ready, own env, migrations runner, outbox relay, internal-event receiver, own Dockerfile + compose profile | BE | 0.5–0.8 | 3 | Each service boots alone; `/ready` checks its own DB; Docker image runs |
| [ ] 0.10 | CI (GitHub Actions): per-service matrix (install, build, test with that service's own DB). **Workflow file written (`.github/workflows/ci.yml`) but not yet run on GitHub** | DO | 0.2 | 3 | PR pipeline green for every service |
| [x] 0.11 | **Logging per `07-LOGGING-SPECIFICATION.md`**: pino JSON logger in `@sc/common`, `TenMinuteFileStream` (new file every 10 min under `logs/<service>/YYYY/MM/DD/`), redaction, request-id correlation across HTTP/events/jobs, `logs:tail`/`logs:trace` scripts, `.gitignore`, Compose bind mount | BE/DO | 0.8, 0.9 | 4 | Window rollover test passes; one request_id visible in gateway + service + consumer files |
| [ ] 0.11b | Log shipper: upload closed 10-minute files to MinIO bucket `sc-logs`; retention cleanup script (optional in P1) | DO | 0.11 | 2 | Closed windows appear in bucket |
| [ ] 0.11c | OpenTelemetry traces + Sentry (or local equivalent) | DO | 0.11 | 2 | Trace spans cross HTTP + event |
| [x] 0.12 | **Design system (revised)**: CSS-variable tokens (light/dark), Inter + Noto Sans Bengali, cookie-based bn/en i18n, minimal UI primitives (Button, Card, Badge, Field, Logo, toggles) — a separate copy in each frontend (no shared package). Web-app: landing + login + portal shells. Admin-panel: login + sidebar shell. Storybook/Figma deferred | DS/FE | 0.2 | 6 | Both build; pages render in en and bn |
| [x] 0.13 | **Frontend projects (revised)**: two independent Next.js 16 + Tailwind 4 projects — `frontends/admin-panel` (:3100; `/center`, `/platform` areas) and `frontends/web-app` (:3200; `/student`, `/teacher`, `/guardian`); own Dockerfile/.env; API base URL = gateway. (i18n bn/en and the shared UI look arrive in 0.12; each project keeps its own copy of UI components) | FE | 0.2 | 4 | Both build, start, and serve their pages |
| [ ] 0.14 | Wireframes for MVP screens (admin panel, portal) | DS | 0.1 | 8* | Reviewed + signed off (parallel with other tasks) |
| [ ] 0.15 | Start SSLCommerz sandbox account + SMS aggregator inquiry | PM | 0.1 | 1 | Sandbox credentials available |

*0.14 runs in parallel and is not on the critical path.

**Exit criteria M0:** `make up` runs the whole stack; a sample request flows Gateway → service → DB with tenant context; an event flows service → RabbitMQ → consumer; CI green.

---

## M1 — Auth + Tenant (Weeks 4–7)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 1.1 | S5 DB migrations (users, roles, permissions, sessions, login_history, otp, guardian_links, tenant_status) + seeds (permissions, system roles) | BE | 0.9 | 4 | Migrations apply clean; seeds idempotent |
| [x] 1.2 | Login, refresh rotation + reuse detection, logout, argon2id, lockout, JWKS | BE | 1.1 | 6 | Auth flow tests incl. stolen-refresh scenario |
| [x] 1.3 | Password forgot/reset via OTP (event → notify stub), change password, invite accept | BE | 1.2, 0.6 | 4 | OTP hashed, expiry + attempts enforced |
| [x] 1.4 | RBAC: roles CRUD, custom roles, user-role assignment with branch scope, permission catalog, Redis permission cache + invalidation | BE | 1.2 | 7 | Custom role limits access in API tests |
| [x] 1.5 | Session/device list + revoke; login history endpoints | BE | 1.2 | 2 | |
| [x] 1.6 | S1 Gateway: routing, JWT verify, rate limits (login/OTP stricter), CORS, request-id generation, `/client-logs` endpoint; BFF aggregation endpoints are added later (8.3), once Core/Billing exist | BE/DO | 1.2 | 4 | 429 under abuse; unauth blocked |
| [x] 1.7 | S2: tenants, branches, tenant_settings (JSON-schema validated, versioned), operating days, holidays, academic sessions | BE | 0.9 | 7 | Settings update emits `settings.updated` |
| [x] 1.8 | Tenant registration flow: create tenant + owner (calls Auth internal API), default roles copied, default settings seeded, `tenant.created` | BE | 1.4, 1.7 | 5 | Saga handles failure/rollback; idempotent |
| [x] 1.9 | Solo-tutor vs center registration variants + business model flags (feature flags drive UI) | BE | 1.8 | 2 | |
| [x] 1.10 | File upload (MinIO) with signed URLs; logo/banner | BE | 0.9 | 3 | |
| [x] 1.11 | Platform admin API: tenant list/approve/suspend/plan assign; platform users | BE | 1.8 | 4 | Suspended tenant blocked at gateway/auth |
| [x] 1.12 | S0a: registration wizard, login, forgot password, tenant profile, branches, settings pages, users & roles UI (role/permission editor) | FE | 0.13, 1.4, 1.7 | 12 | Owner can register, log in, add branch & staff |
| [x] 1.13 | S0c: login, tenant list/detail, approve/suspend, plan assignment | FE | 1.11 | 4 | |
| [x] 1.14 | Tenant-isolation test suite v1 (auto-iterates all endpoints) in CI | QA | 1.7 | 4 | CI fails on any cross-tenant leak |
| [x] 1.15 | Auth security tests: brute force, token tampering, privilege escalation | QA | 1.4 | 3 | |

**Exit criteria M1:** a new coaching center registers, owner logs in, creates a branch, invites a staff user with a custom role; platform admin approves/suspends tenants.

---

## M2 — Academic Structure (Weeks 8–9)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 2.1 | Migrations: education levels, classes, groups, subjects, class_subjects, courses, classrooms, batches, batch_subjects, batch_teachers (teacher link comes M3) | BE | 1.7 | 3 | |
| [x] 2.2 | CRUD APIs + validation + soft delete + plan-limit hooks (e.g., max active batches) | BE | 2.1 | 5 | |
| [x] 2.3 | Batch features: duplicate, status transitions, capacity, subject assignment, filters | BE | 2.2 | 3 | Duplicate copies config with new code |
| [x] 2.4 | Starter templates: seed common BD structure (NCTB class 1–12, SSC/HSC groups, common subjects) selectable at onboarding | BE | 2.2 | 2 | Optional import during onboarding |
| [x] 2.5 | S0a: levels/classes/groups/subjects/classrooms/batches screens, batch create wizard, duplicate action | FE | 2.2 | 8 | |
| [x] 2.6 | Tests: batch rules, tenant isolation additions | QA | 2.3 | 1 | |

**Exit criteria M2:** owner builds class → subjects → batch structure, including a one-to-one batch and a hybrid batch.

---

## M3 — People & Enrollment (Weeks 10–14)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 3.1 | Migrations: students, guardians, student_guardians, teachers (+subjects, branches, availability), enrollments, history, waiting_list, import_jobs | BE | 2.1 | 3 | |
| [x] 3.2 | Student CRUD, ID generation (configurable format), QR token, photo, search (trigram), filters, status changes, soft delete | BE | 3.1 | 6 | Search by name/phone/ID < 200 ms @ 50k rows |
| [x] 3.3 | Guardian CRUD + link/unlink; emit `guardian.link.changed`; Auth projection consumer updates `guardian_links` and revokes stale tokens | BE | 3.2, 1.4 | 5 | Guardian token lists only linked students; unlinking removes access within token TTL or immediately via revocation |
| [x] 3.4 | Guardian account creation (invite via notify) + guardian self endpoints (`/guardian/children`) enforcing link | BE | 3.3 | 4 | Test: guardian A cannot read guardian B's child (403 `GUARDIAN_NOT_LINKED`) |
| [x] 3.5 | Teacher CRUD, qualifications, subjects, branches, availability, employment type, login invite | BE | 3.1 | 5 | |
| [x] 3.6 | Batch ↔ teacher assignment (multiple), workload calc | BE | 3.5, 2.3 | 3 | |
| [x] 3.7 | Enrollment request/approve/reject/transfer/withdraw/re-enroll; kinds regular/trial/temporary; capacity + duplicate checks; history; **approval mandatory**; events | BE | 3.2, 2.3 | 10 | State machine tests; events emitted via outbox |
| [x] 3.8 | Waiting list + promote | BE | 3.7 | 2 | |
| [x] 3.9 | CSV/XLSX import **(CSV on the server; .xlsx is read in the browser and sent as CSV; first sheet only)** for students & teachers: template download, validation, async job, row-level error report | BE | 3.2, 3.5 | 6 | 5k-row import completes in background with report |
| [x] 3.10 | Bulk operations (status, enroll) + export (permission + audit) | BE | 3.2 | 3 | |
| [x] 3.11 | Teacher scope: teacher sees only own batches/students (query-level) | BE | 3.6 | 2 | Test: teacher cannot open other batch's student |
| [x] 3.12 | S0a: student list/profile (tabs), add/edit forms, guardian linking UI, teacher screens, enrollment request + approval queue, waiting list, import wizard **(note: the profile is one panel, not tabs; the import is upload → progress → row report, without column mapping or a preview step)** | FE | 3.2–3.9 | 18 | |
| [x] 3.13 | Tests: scope rules (teacher/guardian/branch), enrollment state machine, import edge cases (Bangla names, phone formats) | QA | 3.11 | 3 | |

**Exit criteria M3:** staff add students/teachers (or import), request an enrollment, owner/admin approves it, guardian can log in and see only their child.

---

## M4 — Scheduling & Attendance (Weeks 15–19)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 4.1 | Migrations: schedule rules, class_sessions with exclusion constraints **(scheduling tables done; attendance tables come with 4.8)** | BE | 3.6 | 3 | Overlap rejected at DB level |
| [x] 4.2 | Schedule rules CRUD + **session generator** (range, skip holidays/non-operating days, idempotent) | BE | 4.1, 1.7 | 6 | Generating twice creates no duplicates |
| [x] 4.3 | Conflict detection service (teacher, room; optional student overlap) + `check-conflicts` + friendly 409 errors | BE | 4.1 | 4 | Race-condition test (two parallel creates) → one wins |
| [x] 4.4 | One-time classes, edit, cancel, reschedule (events), online link | BE | 4.3 | 4 | |
| [x] 4.5 | Substitute teacher + suggestions (free + subject-qualified + available) | BE | 4.3, 3.5 | 3 | |
| [x] 4.6 | Session completion (actual times, topic, remarks, announcement) | BE | 4.4 | 2 | |
| [x] 4.7 | Calendar API (day/week/month, holidays merged) + role-scoped `/me/schedule` | BE | 4.2 | 3 | |
| [x] 4.8 | Attendance: roster, bulk mark, statuses (present/absent/late/excused/left early), absence reasons, edit window rule | BE | 4.1, 3.7 | 5 | Only enrolled students listed |
| [x] 4.9 | QR attendance: student QR/ID card data, scan endpoint, late threshold from settings, duplicate-scan protection | BE | 4.8 | 3 | |
| [x] 4.10 | Attendance corrections request/approve | BE | 4.8 | 2 | |
| [x] 4.11 | Teacher attendance (check-in/out, daily sheet, monthly hours) + basic leave | BE | 3.5 | 4 | |
| [x] 4.12 | Events: `attendance.absent`, `attendance.low_threshold` (nightly job), monthly summary job | BE | 4.8 | 3 | Rules read from `attendance.rules` setting |
| [ ] 4.13 | Reports: batch attendance, student %, low attendance, export XLSX/PDF **(Partly done: batch, student and low-attendance reports with CSV export; Excel download and a print / Save-as-PDF view of the batch report are done too)** | BE | 4.8 | 4 | |
| [ ] 4.14 | S0a: calendar (day/week/month), rule builder, conflict UI, session detail/complete, substitute flow, attendance sheet, QR scanner (browser camera), corrections queue, teacher attendance, reports **Partly done: everything ships in the admin panel — calendar, rule builder, conflicts, class details (move / cancel / substitute / complete), the attendance sheet in the class panel, QR scanner (camera where the browser supports it, otherwise type the code), corrections queue, reports with CSV, ID cards, teacher day sheet and leave approval; the teacher monthly-hours and leave screens are done too** | FE | 4.2–4.13 | 18 | |
| [ ] 4.15 | S0b (teacher): today's classes, take attendance, mark complete; student: schedule + attendance history **Partly done: teacher, student and guardian portals show their upcoming classes (next 7 days); teachers take attendance (sheet, check in/out, leave request) from the web app and students/guardians see percentage and history; offline drafts come with 8.8** | FE | 4.7, 4.8 | 6 | Works well on phone |
| [ ] 4.16 | Tests: conflict matrix, DST-free timezone handling (Asia/Dhaka), QR misuse, load: 500 students scanning in 5 min **Partly done: conflict matrix, the parallel-create race and Asia/Dhaka date handling are tested (schedule.test.ts); QR misuse (unknown / replaced / other-center cards, duplicate scans, inactive students, overlapping classes, wrong teacher) is tested (attendance.test.ts); the 500-students-in-5-minutes load test is done (`scan-load.mjs`: 500 scans in about 8 s, p95 under 0.5 s)** | QA | 4.9 | 3 | |

**Exit criteria M4:** schedule generated for a batch, conflicts are blocked, teacher takes attendance on phone or scans QR, guardian-absence event is emitted.

---

## M5 — Notifications & Audit (Weeks 20–22; start 5.1–5.3 earlier in parallel with M1 if capacity)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [ ] 5.1 | Migrations: templates, recipient_refs, notifications, delivery_attempts, sms_usage, audit_logs **(Partly done: the `notifications` inbox table with tenant isolation; the rest comes with 5.3–5.7)** | BE | 0.9 | 2 | |
| [ ] 5.2 | Consumers with idempotency (event → resolve recipients → apply tenant preferences → render template → enqueue per channel) | BE | 0.6, 5.1 | 6 | Duplicate event = no duplicate notification |
| [ ] 5.3 | Channel providers: **MockSmsProvider**, email (SMTP→Mailpit), in-app; provider interface + retry/backoff + DLQ | BE | 5.2 | 4 | Failed provider retries then DLQs |
| [ ] 5.4 | Default templates bn/en for P1 events: OTP/invite, enrollment confirmation, class cancel/reschedule, absence, low attendance, payment success, due reminder, invoice created | BE | 5.2 | 3 | |
| [ ] 5.5 | Template override APIs + preview; notification logs API; SMS usage metering and plan-limit check **(Partly done: the notification (delivery) log API and per-center template overrides with preview; SMS metering waits for SMS in MVP 2; delivery-log rows are kept 90 days)** | BE | 5.2 | 3 | |
| [x] 5.6 | In-app inbox APIs + unread count (polling now; SSE/WebSocket later) **(Done: list / unread count / mark one / mark all; filled by class-change, attendance and plan events for people with a login)** | BE | 5.2 | 2 | Own messages only; replayed event = one message |
| [x] 5.7 | Audit writer consumer + audit viewer/export API; ensure emitters exist for: role changes, login events, refunds, waivers, payment verify, exports, settings, enrollment approvals **(Partly done: viewer + CSV export API, and lines with before / after for enrollment decisions, settings, deletions, attendance corrections plus the existing exports / bulk / imports; role changes, user suspensions / resets and sign-ins now arrive from Auth as events; refunds / waivers / payment verification get their lines when billing (M6) is built)** | BE | 5.1 | 4 | Sensitive actions produce audit rows with before/after |
| [x] 5.8 | Notification preferences (settings schema + UI); announcements to batch/class **(Done: email / in-app / class changes / announcements / attendance alerts choices honored by every notice; "Announce" to a batch with history; a teacher\'s after-class announcement already existed)** | BE/FE | 5.2 | 3 | Switched-off kind = nobody told; announcement reaches students, guardians, teachers once each |
| [x] 5.9 | S0a/S0b: bell + inbox, template editor, notification logs, audit log viewer **(Partly done: the bell + dropdown inbox in the admin panel and in the student / teacher / guardian portals; the audit log viewer, the delivery log and the template editor in the admin panel; the SMS usage view comes with SMS in MVP 2)** | FE | 5.5–5.7 | 5 | |
| [ ] 5.10 | Wire earlier flows to real events (OTP, invites, enrollment, session cancel, attendance) and test end-to-end | QA | 5.4 | 3 | |

**Exit criteria M5:** absence marked → guardian receives (mock) SMS + in-app; audit log shows sensitive actions; tenant can tweak templates/preferences.

---

## M6 — Billing Core (Weeks 22–28)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [x] 6.1 | Migrations (billing schema) + projections consumers (`student_refs`, `enrollment_refs`) | BE | 3.7, 0.6 | 4 | Projections stay in sync after student updates |
| [x] 6.2 | Fee plans CRUD for all models (monthly, per-class, subject, batch, one-time, installment, admission, registration, exam, material, custom, free/scholarship) + rules per class/subject/batch/teacher/session | BE | 6.1 | 8 | Price resolver unit tests: 30+ cases |
| [ ] 6.3 | Discount engine: student-specific, sibling (guardian-phone grouping), scholarship, promo code; priority + stacking; validity | BE | 6.2 | 6 | Deterministic results; preview endpoint **(Partly done: student, sibling, scholarship, stacking; promo codes and validity dates on screen done (M6-11); price check endpoint and screens done (M6-13))** |
| [ ] 6.4 | Consumers: `enrollment.approved` → fee assignment (price snapshot) + first invoice (admission/registration fees); `.transferred/.withdrawn` → adjust/stop **(Partly done: a plan put on a batch follows new students; leavers stop being billed; admission and registration invoices are made at enrollment, see M6-06)** | BE | 6.2, 3.7 | 6 | Idempotent; replay safe | partly: one-time fees (admission, registration) are invoiced when a student joins (M6-06) |
| [ ] 6.5 | Invoice generation: monthly batch job (BullMQ), idempotent via unique period index, per-tenant chunking, due dates, grace, installment schedules **(Partly done: from the screen or automatically (hourly job), safe to repeat; a simple timer, not BullMQ; not load-tested)** | BE | 6.4 | 7 | Re-running creates 0 duplicates; 5k invoices < 2 min |
| [ ] 6.6 | Manual/custom invoices (exam, material, custom), adjustments, void (with approval) | BE | 6.5 | 4 | partly: one-off invoices done (M6-05); request-then-approve waivers still to do |
| [ ] 6.7 | Ledger (append-only) + posting rules for invoice/payment/discount/waiver/refund; invariants tests **(Partly done: invoice, discount, late fee, waiver, payment, reversal and cancellation; no property tests)** | BE | 6.5 | 5 | Debits = credits property tests |
| [ ] 6.8 | Payments: counter cash, bank, manual bKash/Nagad/Rocket w/ TrxID; partial payments; allocation across invoices/installments; idempotency; duplicate-TrxID guard **(Partly done: one payment covers one invoice)** | BE | 6.7 | 7 | Concurrent double-submit creates one payment | plus (M6-10): one payment can cover several invoices of a student at the counter |
| [ ] 6.9 | Verification queue (maker-checker, can't verify own entry) **(Partly done: entries without approval rights and all student / guardian reports wait; someone with approval rights accepts their own entry, so a solo tutor is not blocked)** | BE | 6.8 | 2 | |
| [x] 6.10 | Late-fee job after grace; overdue status job; `invoice.overdue` / reminder events | BE | 6.5 | 3 | |
| [ ] 6.11 | Waivers & refunds with approval workflow + ledger reversals | BE | 6.7 | 5 | Approval required per tenant setting; audited **(Partly done: full reversal / refund and waiver by someone with approval rights, audited; waivers can be requested then approved by another person (M6-07); partial refunds (M6-12))** |
| [ ] 6.12 | Receipts & invoice PDFs: Bangla-capable HTML→PDF (headless Chromium), numbering sequences, store in MinIO | BE | 6.8 | 5 | Bangla glyph snapshot test passes | partly: receipts and invoices open as a print page / Save-as-PDF (M6-08); no server-made, stored PDF |
| [ ] 6.13 | Billing portal endpoints (`/me/*`) enforcing student/guardian scope (+`can_view_fees`) **(Partly done: scope enforced; no `can_view_fees` switch)** | BE | 6.5, 3.4 | 3 | Guardian only sees linked children's invoices |
| [ ] 6.14 | S0a: fee plan builder (forms driven by model type), discount rules, student discounts, invoice list/detail, collect-payment screen (counter), verification queue, refund/waiver requests & approvals, dues & overdue lists **(Partly done: the Fees page with fee plans, special prices and a price check; Invoices & payments with who pays, invoice list, counter payment, verification queue, receipts and where to pay)** | FE | 6.2–6.11 | 20 | |
| [x] 6.15 | S0b: student/guardian "my dues", invoice list, receipt download | FE | 6.13 | 4 | |
| [ ] 6.16 | Financial tests: rounding, partial-payment edge cases, refund after partial, proration on mid-month enrollment (deferred to the next MVP by the owner), concurrency | QA | 6.8 | 5 | | partly (M6-09): rounding, partial and tiny payments, refund/mistake after partial, waiver after partial, same-moment payments, waiver/payment races and a ledger-vs-invoices check all pass; proration of a mid-month joiner is NOT built (a monthly fee is billed in full) |
**Exit criteria M6:** enrollment approval auto-creates invoices; accountant collects cash/manual wallet payments; partial payments, discounts, waivers, refunds with approval; receipts in Bangla; ledger balanced.

---

## M7 — SSLCommerz Online Payments (Weeks 29–30)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [ ] 7.1 | `PaymentGateway` interface + SSLCommerz adapter (session init, validation API, refund API stub, IPN parsing) **(Partly done: factory, session, validation, transaction query; no refund API; checked by hand against the sandbox with the sample store, not in automated tests)** | BE | 6.8 | 5 | Contract tests with sandbox |
| [x] 7.2 | `initiate` endpoint; `gateway_transactions`; amount recomputed server-side; redirect URLs | BE | 7.1 | 3 | |
| [ ] 7.3 | IPN webhook: source checks, call validation API, verify amount/currency/tran_id, idempotent completion → payment completed → ledger/receipt/events **(Partly done: all but source (IP) checks; a wrong amount waits for a person)** | BE | 7.1 | 5 | Replay IPN 5× → single completion; tampered amount rejected |
| [ ] 7.4 | Success/fail/cancel return pages; status polling; reconciliation job for stuck `initiated` payments **(Partly done: return to the portal with a message and the hourly re-check; no status polling)** | BE | 7.3 | 3 | Stuck payment resolved by scheduled re-validation |
| [ ] 7.5 | UI: "Pay online" in S0b (student/guardian) and S0a counter; payment status screen; failed-payment retry **(Partly done: student and guardian pay and retry; no online button at the counter)** | FE | 7.2 | 4 | |
| [ ] 7.6 | Local testing setup: Cloudflare Tunnel/ngrok for IPN, docs; end-to-end sandbox run (success, fail, cancel, duplicate IPN, delayed IPN) | QA/DO | 7.3 | 3 | Test scenarios documented and passing |

**Exit criteria M7:** a guardian pays an invoice via SSLCommerz sandbox (bKash/card), invoice marked paid only after validation, receipt generated, SMS (mock) sent.

---

## M8 — Dashboards, Reports & Portal polish (Weeks 31–33)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [ ] 8.1 | Core dashboard queries (+ materialized views / cache): students, admissions, teachers, active batches, today's classes, attendance overview, enrollment trend | BE | M4 | 5 | Dashboard < 500 ms p95 with seeded 20k students |
| [x] 8.2 | Billing dashboard: month revenue, dues, overdue, collection trend | BE | M6 | 3 | done (M8-01) |
| [x] 8.3 | BFF aggregation endpoints with timeouts + partial-failure handling | BE | 8.1, 8.2 | 4 | done (M8-04): gateway `GET /dashboard`, tested with billing down |
| [x] 8.4 | Financial reports: daily/monthly collection, batch & subject revenue, student ledger, outstanding, overdue, discounts, refunds, cash summary; XLSX + PDF export (permission + audit) | BE | M6 | 8 | | partly: payments-received and who-owes downloads (CSV for Excel) done (M8-01); no PDF, batch/subject revenue, refunds or cash summary yet |
| [ ] 8.5 | Student & teacher & guardian dashboards (S0b): upcoming classes, attendance, dues, notices; guardian multi-child switcher | FE | 8.3 | 8 | Mobile-first QA on low-end Android |
| [x] 8.6 | S0a dashboards for Owner, Accounts, Academic coordinator (role-based home) | FE | 8.3 | 6 | done (M8-03): a "Needs your attention" card built from the person's permissions; tiles and money card already hide what they cannot read |
| [ ] 8.7 | Accessibility + loading/empty/error states + bulk actions pass | FE | 8.5 | 4 | Lighthouse a11y ≥ 90 | partly (M8-07): scripted checks pass on the main screens; no real Lighthouse score yet |
| [x] 8.8 | PWA install + offline-tolerant attendance draft (queue and sync) | FE | 4.15 | 3 | Marks saved offline sync when online |

---

## M9 — Hardening & Pilot Release (Weeks 34–36)

| ID | Task | Tag | Depends | Est | Done when |
|---|---|---|---|---|---|
| [ ] 9.1 | Security review: OWASP ASVS L2 checklist, dependency/SAST scans, secret scanning, headers/CORS, file-upload abuse tests | QA/BE | all | 5 | No high/critical open |
| [x] 9.2 | Tenant-isolation suite expanded to all endpoints + events + exports + files | QA | all | 3 | Green in CI | done (M9-01): billing joins core and auth with a route-discovering suite; notify has per-controller isolation tests; exports are covered by the same id/list checks (their files are made in the browser) |
| [ ] 9.3 | Load tests (k6): attendance burst, invoice generation, dashboard, login; fix hotspots, add missing indexes | QA/BE | all | 5 | Meets targets (see §10) |
| [ ] 9.4 | Backup/restore drill (Postgres PITR/dumps, MinIO), runbooks | DO | all | 3 | Restore verified |
| [ ] 9.5 | Data privacy basics: guardian consent text, data export/delete requests flow for a student, retention notes | BE | all | 3 | |
| [ ] 9.6 | Bangla PDF & UI QA pass; copy review (Bangla/English) | QA/DS | all | 3 | |
| [x] 9.7 | Seed & demo tenants; user guide + quick videos for owners/staff/teachers | DS | all | 4 | M9-02 |
| [ ] 9.8 | API docs finalised (OpenAPI aggregated) + contract tests | BE | all | 2 | |
| [ ] 9.9 | Pilot deployment decision (hosting choice) + deploy scripts; staging environment | DO | all | 5 | Staging reachable with TLS |
| [ ] 9.10 | Pilot onboarding with 3–5 centers (solo tutor, class-based, multi-branch); feedback log; bug triage | PM | 9.9 | – | Feedback prioritized for Phase 2 |

---

## 10. Quality Gates & Targets

| Area | Target |
|---|---|
| Test coverage | ≥ 80% on domain logic (fee engine, discount, conflict detection, enrollment FSM, ledger); ≥ 60% overall |
| API latency (p95) | Reads < 300 ms; dashboard < 500 ms; writes < 500 ms (excl. PDF/exports) |
| Throughput | 1,000 concurrent users per tenant burst; 500 QR scans in 5 min; invoice gen 5k/2 min |
| Security | 0 high/critical vulns; RLS on all tenant tables; all sensitive actions audited |
| Reliability | No lost events (outbox); all consumers idempotent; DLQ monitored |
| UX | Core flows ≤ 3 clicks from home; mobile-first checked on 360 px width; Lighthouse perf ≥ 80 on 4G |

### Definition of Done (every task)
1. Code reviewed and merged; CI green.
2. Unit + integration tests written; tenant-isolation test added for new endpoints.
3. OpenAPI/event schema updated; migrations backward-compatible.
4. Permissions + audit events added for sensitive actions.
5. UI has loading, empty, error states; Bangla + English strings.
6. Demoed against acceptance criteria.

---

## 11. Team Sizing & Critical Path

**Critical path:** M0 → M1 (Auth/Tenant) → M2 → M3 → M4 → M6 → M7 → M9. M5 (notifications) starts early in parallel; M8 frontend work overlaps.

| Team | Calendar for ~337 dev-days |
|---|---|
| 2 developers | ~8–9 months |
| 4 developers (2 BE, 2 FE) + part-time QA/DevOps | **~5–6 months (plan above assumes this: ~36 weeks with buffers)** |
| 6 developers | ~4 months, but coordination overhead rises |

**Parallelization suggestions (4-dev team):**
- BE-1: Auth → Core academic/people → scheduling/attendance.
- BE-2: Gateway/infra libs → Notifications → Billing → SSLCommerz.
- FE-1: Admin panel (S0a) screens in step with backend milestones.
- FE-2: Portal (S0b), platform admin (S0c), design system, dashboards.

---

## 12. Risks & Mitigations (execution)

| Risk | Impact | Mitigation |
|---|---|---|
| Fee/discount rules explode in complexity | Billing slips | Ship 4–5 models first (monthly, batch, one-time, installment, admission); the rest are configuration variants on the same engine; maintain price-resolver test table |
| SSLCommerz sandbox/IPN issues locally | M7 delays | Tunnel setup in M0; start merchant application early; build re-validation/reconciliation job |
| Scheduling conflict edge cases | Bugs at pilot | DB exclusion constraints + property tests; start with weekly recurrence only |
| Bangla PDF rendering | Rework | Chromium pipeline decided up front; snapshot tests from first receipt |
| Distributed complexity | Slow dev | Only 5 backend services; shared libs; Compose one-command; contract tests |
| Scope creep from pilot users | Delays | Phase 2 backlog; change only via triage |
| Tenant data leakage | Critical | RLS + isolation tests from M0, required in CI |

---

## 13. Immediate Next Actions (this week)

1. Confirm milestone scope and team size → lock calendar.
2. Run **0.1–0.3**: create tracker backlog, scaffold monorepo, bring up Docker Compose stack.
3. Parallel: apply for SSLCommerz sandbox (0.15), start wireframes (0.14).
4. Then start M1 (Auth + Tenant) — everything else depends on it.

Ready to begin **M0 implementation** (monorepo + Docker Compose + shared libs) when you say go.
