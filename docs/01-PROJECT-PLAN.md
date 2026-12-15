# Smart Coaching Center Management Platform — Project Plan

Status: Draft v1 · Date: 2026-11-04
Companion doc: `02-MICROSERVICES-ARCHITECTURE.md`

---

## 1. Vision & Scope

A multi-tenant SaaS for the Bangladesh education market. One platform serves private tutors, single-branch coaching centers, hybrid/online institutes and multi-branch organizations. **Core principle: nothing is hard-coded to one business model — enrollment, fees, scheduling, grading and notifications are all tenant-configurable.**

Target users: Platform staff, Center owners/admins, Branch managers, Academic coordinators, Accountants, Receptionists, Teachers, Students, Guardians.

---

## 2. Suggestions & Additions to the Original Brief

These are things the brief does not say, but I recommend deciding now.

| # | Suggestion | Why |
|---|-----------|-----|
| 1 | **Start as a modular monolith, split into microservices along module boundaries** (see doc 02 for a hybrid path) | A small team running 15+ services from day 1 will spend most of its time on infra. Clean module boundaries now make extraction cheap later. |
| 2 | **Configuration engine as a first-class module** (tenant settings, feature flags, fee rules, enrollment rules) | The brief's "no code-level changes" requirement lives or dies here. |
| 3 | **Fee Rule Engine** — rules as data (JSON/DSL): fee base × discounts × scholarships × late charges | 11 payment models + discount types will otherwise become unmaintainable `if` chains. |
| 4 | **Immutable ledger for money** (append-only transactions, reversals not edits) | Audit, refunds, reconciliation, approval flow. |
| 5 | **Idempotency keys + webhook signature verification** for bKash/Nagad/Rocket/SSLCommerz | Duplicate callbacks are the #1 payment bug. |
| 6 | **Postgres Row-Level Security (RLS)** with `tenant_id` on every row | Defense-in-depth for tenant isolation beyond app-level checks. |
| 7 | **Notification credit/cost tracking per tenant** (SMS is paid) | SMS costs money; plan limits need metering. |
| 8 | **Offline-tolerant attendance** (mobile app queues scans) | Coaching rooms have poor connectivity. |
| 9 | **Data import tools** (Excel/CSV import of students, teachers, fees) | The biggest onboarding blocker for existing centers. |
| 10 | **Bangla-first design**: Noto Sans Bengali / Kalpurush fonts, Bijoy-free Unicode, Bangla numerals option, Bangla PDF via headless Chromium | PDF Bangla rendering is a common failure point. |
| 11 | **PDPA/privacy posture** (Bangladesh Data Protection Act context): minors' data, guardian consent, data export/delete | Students are mostly minors. |
| 12 | **Soft deletes + archival** on academic/financial data | Legal/audit and dispute resolution. |
| 13 | **Public API + webhooks** for Enterprise tier | In the brief ("API access"), needs versioning strategy early. |
| 14 | **Demo/sandbox tenant generator** | Sales and onboarding. |
| 15 | **Observability from day 1** (OpenTelemetry, structured logs, Sentry) | Mandatory once there is more than one deployable. |

---

## 3. Functional Requirement Modules (Condensed)

Modules map 1:1 to the original brief sections.

| Code | Module | Brief § | Phase |
|------|--------|---------|-------|
| M01 | Identity, RBAC, sessions, 2FA | 2, 20 | 1 |
| M02 | Tenant & Onboarding, branches, settings | 3 | 1 |
| M03 | Academic Structure (levels, classes, subjects, batches…) | 4 | 1 |
| M04 | Student Management & Enrollment | 5 | 1 |
| M05 | Teacher Management (+ compensation in P3) | 6 | 1 |
| M06 | Scheduling & Class Sessions | 7 | 1 |
| M07 | Attendance (student + teacher) | 8 | 1 |
| M08 | Fees, Billing & Payments | 9 | 1 |
| M09 | Basic Dashboard | 19 | 1 |
| M10 | Examination & Results | 11 | 2 |
| M11 | Assignments | 12 | 2 |
| M12 | Learning Materials | 13 | 2 |
| M13 | Feedback & Messaging | 14 | 2 |
| M14 | Notifications | 16 | 2 (basic SMS/in-app in P1) |
| M15 | Guardian Portal | 17 | 2 |
| M16 | Community Forum | 15 | 3 |
| M17 | Online Classes / Recorded lessons / LMS | 20 | 3 |
| M18 | Expense & Accounting | 10 | 3 |
| M19 | Analytics & BI | 19 | 3→4 |
| M20 | Smart Scheduling (auto timetable) | 20 | 3 |
| M21 | SaaS Subscription & Billing | 21 | 4 |
| M22 | Public Profile, Admissions, Leads, Referrals | 20 | 4 |
| M23 | AI Assistant | 20 | 4 |

---

## 4. Roles & Permission Model

**Model:** RBAC + scoped grants.

- `Permission = module.resource.action` e.g. `fees.invoice.create`, `students.profile.read`.
- `Role` = named set of permissions, per tenant (system roles seeded, custom roles creatable).
- `Assignment` = user + role + **scope** (tenant | branch | batch | own-students).
- Special data rules: Teacher sees only assigned batches/students; Guardian sees only linked children; financial permissions are separate and default-deny; sensitive actions (refund, waiver, export) require **approval workflow** + audit log.

### Permission Matrix (summary)

Legend: C=create R=read U=update D=delete A=approve  `own`=own records only  `br`=branch scope  –=none

| Module | Owner | Center Admin | Branch Mgr | Academic Coord | Accounts Mgr | Reception | Teacher | Student | Guardian |
|---|---|---|---|---|---|---|---|---|---|
| Tenant settings | CRUD | RU | R | – | – | – | – | – | – |
| Branches | CRUD | CRU | R(own br) | – | – | – | – | – | – |
| Roles & users | CRUD | CRU | R | – | – | – | – | – | – |
| Academic structure | CRUD | CRUD | RU br | CRUD | R | R | R | R | R |
| Students | CRUD | CRUD | CRUD br | RU | R | CRU | R (own batches) | R own | R linked |
| Enrollment | CRUDA | CRUDA | CRU+A br | CRU | R | CRU | R | R own | R linked |
| Teachers | CRUD | CRUD | R br | R | R | R | R own | – | – |
| Scheduling | CRUD | CRUD | CRUD br | CRUD | R | R | RU own | R own | R linked |
| Attendance | R | CRUD | CRU br | CRU | R | CR | CRU own batch | R own | R linked |
| Fees config | CRUD | R | R | – | CRU | – | – | – | – |
| Payments/invoices | CRUD | R | R br | – | CRUD(+A) | CR (collect) | – | R own | R linked |
| Refund/waiver | A | – | – | – | C | – | – | – | – |
| Expenses/accounting | CRUD | R | R br | – | CRUD | – | – | – | – |
| Exams & results | CRUD | CRUD | R br | CRUD | R | – | CRU own | R own | R linked |
| Assignments | R | R | R | R | – | – | CRUD own | CRU own | R linked |
| Materials | R | CRUD | R | CRUD | – | – | CRUD own | R enrolled | R linked |
| Feedback | R | R | R | R | – | – | R own | C | C |
| Forum | Moderate | Moderate | Moderate | Moderate | – | – | Moderate own | CRU | – |
| Reports/export | R+Export | R+Export | R br | R | R fin+Export | – | R own | – | – |
| Audit logs | R | R | – | – | – | – | – | – | – |

Platform roles: Super Admin (all), Platform Admin (tenants, plans), Support Manager (read-only impersonation with audit), Platform Billing Manager (subscription billing only).

---

## 4a. Key Business Rules (Design Notes)

**Enrollment:** Enrollment = (student, target, type, status, dates, price snapshot). Target = program | class | subject | batch. Types: regular, trial, temporary. Status: pending → approved → active → completed/withdrawn/transferred. Tenant picks which workflow steps are on (auto-approve vs approval).

**Scheduling conflicts:** teacher, classroom, and (optionally) student overlap check at write time; DB-level exclusion constraint (`tstzrange` + `EXCLUDE USING gist`) as the final guard.

**Fee engine:** `FeePlan` (model type, base amount, recurrence) → `FeeAssignment` (to enrollment) → `Invoice` generation job (monthly cron per tenant) → apply `DiscountRules` in priority order → `Payment` allocation (partial, installments) → late-fee job after grace. All in ledger form.

**Payment verification:** online gateways auto-verify via webhook + server-side confirm; manual bKash/Nagad/Rocket (TrxID entry) goes to a verification queue for Accounts.

---

## 5. Technology Summary

(Details and reasoning in doc 02.)

- Backend: TypeScript + NestJS (primary), Python FastAPI (AI/analytics)
- DB: PostgreSQL (RLS), Redis, OpenSearch/Meilisearch (search), S3-compatible object storage
- Messaging: RabbitMQ (events/jobs) — upgrade path to Kafka/NATS
- Web: Next.js + Tailwind + shadcn/ui, i18n (next-intl)
- Mobile: Flutter (or React Native if the team is JS-heavy)
- Infra: Docker, Kubernetes (or ECS) in prod, Docker Compose locally; GitHub Actions CI/CD; Terraform
- Observability: OpenTelemetry, Grafana/Prometheus/Loki, Sentry

---

## 6. Phased Roadmap

Estimates assume a team of ~5–7 (2–3 BE, 2 FE, 1 mobile, 1 QA/DevOps, 1 PM/designer). Adjust to real team size.

| Phase | Scope | Duration |
|---|---|---|
| 0 — Foundations | Deliverables doc (ER, API contracts, wireframes), repo/monorepo, CI/CD, design system, tenancy skeleton | 3–4 wks |
| 1 — MVP | M01–M09 (+ basic SMS/in-app notifications, Excel import) | 14–18 wks |
| 2 — Academic | M10–M15 | 12–14 wks |
| 3 — Advanced | M16–M20, mobile apps | 14–18 wks |
| 4 — SaaS & AI | M21–M23, gateways, BI | 12–16 wks |

**Pilot:** release MVP to 3–5 friendly coaching centers (one solo tutor, one class-based, one multi-branch) and let their feedback shape Phase 2.

### MVP Priority (MoSCoW)

- **Must:** auth/RBAC, tenant onboarding, academic structure, students, teachers, batches, enrollment, scheduling w/ conflict detection, manual + QR attendance, fee plans, invoices, manual payments (cash, bKash/Nagad manual TrxID), receipts (Bangla PDF), SMS for absence/due, owner dashboard, audit log.
- **Should:** installments, discounts/waivers w/ approval, CSV import, guardian read-only link.
- **Could:** QR attendance via mobile, bank transfer reconciliation.
- **Won't (in MVP):** forum, AI, public profile, subscription billing (use manual plan assignment by platform admin).

---

## 7. Testing Strategy

- **Unit:** domain logic (fee engine, conflict detection, GPA/grade calc) — target ≥80% on those modules.
- **Integration:** per-service with real Postgres/Redis/RabbitMQ via Testcontainers.
- **Contract tests:** Pact (or OpenAPI-based) between services/gateway/clients.
- **Tenant isolation tests:** automated suite that tries cross-tenant reads/writes on every endpoint — must fail CI if any leak.
- **E2E:** Playwright for web critical journeys (enroll → invoice → pay → attend).
- **Payments:** sandbox for each gateway; webhook replay/duplicate tests.
- **Load:** k6 — target e.g. 1,000 concurrent users per tenant bursts at class start (attendance) and month start (invoice generation).
- **Security:** OWASP ASVS checklist, dependency scanning, SAST, pen-test before public launch.
- **Localization:** Bangla PDF snapshot tests; Bangla input validation (phone, names).

---

## 8. Deployment Architecture (High Level)

- Environments: local (Compose) → dev → staging → prod.
- Region: AWS ap-southeast-1 (Singapore) or a Bangladesh-hosted provider if latency/data-residency requires; CDN (Cloudflare) in front.
- Postgres managed (RDS/Cloud SQL) with PITR backups, daily snapshots, cross-region copy.
- Object storage with lifecycle rules; video via HLS (Mux/Cloudflare Stream/Bunny) rather than self-hosted transcoding.
- Secrets in a vault/secret manager; per-service least-privilege DB roles.
- Zero-downtime rolling deploys; DB migrations backward-compatible (expand/contract).

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Over-engineering with too many services early | Phased extraction; modular monolith core (doc 02) |
| Scope too large | Strict MVP gate; pilot-driven Phase 2 |
| Payment gateway onboarding delays (bKash/Nagad merchant approval takes weeks) | Start merchant applications in Phase 0; MVP uses manual verification |
| SMS cost/deliverability (BD operators, masking rules, BTRC) | Use an aggregator; register sender ID early; meter per tenant |
| Bangla PDF/font issues | Chromium-based rendering; snapshot tests from Phase 1 |
| Tenant data leakage | RLS + automated isolation tests + code review rule |
| Poor connectivity for users | Offline-tolerant mobile; lightweight pages; PWA |

---

## 10. Decisions Made (2026-11-04)

| # | Topic | Decision |
|---|-------|----------|
| 1 | Team size / skills | Not a constraint; default to the recommended stack (NestJS + Next.js + Postgres). |
| 2 | Hosting | Run **locally** (Docker Compose) for now; cloud provider TBD. Keep everything containerized and cloud-agnostic; no Kubernetes or managed-cloud dependencies until hosting is chosen. |
| 3 | Payment gateway | **SSLCommerz first** (covers cards, bKash, Nagad, Rocket, banking via one integration). Manual verification flow stays for cash/bank transfer. Direct bKash/Nagad APIs deferred. Wrapped behind a gateway-adapter interface so others can be added later. |
| 4 | Client | **Responsive website only** (Next.js, mobile-first, installable PWA later). No native mobile apps in Phase 1–2; revisit in Phase 3. |

### Still open (non-blocking)
- Launch target date and pilot customers.
- Tenancy: shared DB with RLS (default) — dedicated DB for Enterprise tenants is a later option.

---

## 11. Deliverables Checklist (from brief §25)

| # | Deliverable | Where / When |
|---|---|---|
| 1 | Functional requirements | This doc §3–4 → expand per module in Phase 0 |
| 2 | Roles & permission matrix | §4 (refine in Phase 0) |
| 3 | System architecture diagram | Doc 02 §3 |
| 4 | ER diagram | Phase 0 (dbdiagram.io / draw.io) |
| 5 | DB schema | Phase 0, per-service migrations |
| 6 | API docs | OpenAPI per service, aggregated at gateway |
| 7 | User journeys | Phase 0 |
| 8 | Module dependency diagram | Doc 02 §4 |
| 9 | Wireframes | Phase 0 (Figma) |
| 10 | Roadmap | §6 |
| 11 | MVP scope | §6 |
| 12 | Testing strategy | §7 |
| 13 | Deployment architecture | §8 + doc 02 §8 |

Suggested next step: confirm §10 answers, then I produce deliverables 4, 5, 6 (ER + schema + OpenAPI) for the MVP modules.
