# Phase 1 (MVP) — Features & Service Mapping

Status: Draft v1 · Date: 2026-11-04
Related: `01-PROJECT-PLAN.md`, `02-MICROSERVICES-ARCHITECTURE.md`

Decisions applied: local Docker Compose, website only (Next.js), SSLCommerz first, NestJS backend.

---

## 1. Phase 1 Services (Deployables)

| # | Deployable | Type | Contains (internal modules) | Framework |
|---|-----------|------|------------------------------|-----------|
| **S0a** | **Client Admin Panel** | Frontend (own app) | Panel for coaching-center staff: Owner, Center Admin, Branch Manager, Academic Coordinator, Accounts Manager, Receptionist. Students, teachers, batches, scheduling, attendance, fees, reports, settings, roles, audit viewer | Next.js + Tailwind + shadcn/ui + next-intl |
| **S0b** | **User Portal** | Frontend (own app) | Mobile-first site for Teacher, Student, Guardian (today's classes, attendance, dues, receipts, linked children) | Next.js (PWA-ready) |
| **S0c** | **Platform Admin Panel** | Frontend (own app) | Our internal panel: Super Admin / Platform Admin / Support. Tenant list, approve/suspend, assign plan, platform-wide audit | Next.js |
| **S1** | **API Gateway (+BFF)** | Edge | Routing, JWT verification, rate limiting, tenant resolution, dashboard aggregation | Kong (or Traefik) + thin NestJS BFF |
| **S5** | **Auth Service** | Separate (security boundary) | `authentication` (login, JWT, refresh rotation, password reset, sessions/devices, login history), `authorization` (users, roles, custom roles, permissions, scopes), `guardian-access` (guardian account + verified student link), `platform-users` | NestJS |
| **S2** | **Core Service** | Modular monolith | `tenant-config`, `academic`, `people` (students/teachers/guardians/enrollment), `scheduling`, `attendance`, `dashboard-read` | NestJS |
| **S3** | **Billing & Payments Service** | Separate (security + money) | `fee-config`, `invoicing`, `ledger`, `payments`, `sslcommerz-adapter`, `receipts`, `discounts-waivers`, `refunds` | NestJS |
| **S4** | **Notification & Audit Worker** | Event consumer | `notification-dispatch` (SMS/in-app/email), `templates`, `audit-log-writer` | NestJS (worker, no public API except notification-read) |

Frontends S0a/S0b/S0c live in one monorepo and share a UI kit and API client; they are three separate Next.js apps so that staff, end-user and platform-admin permissions and bundles never mix.

Infrastructure (all local via Docker Compose): PostgreSQL (schema per service + RLS), Redis, RabbitMQ, MinIO (files), Mailpit (dev email), Meilisearch (optional in P1).

**Boundary rules**
- Core ↔ Billing: communicate by **events** (`enrollment.approved`, `payment.completed`) and a small sync API (Billing asks Core "is enrollment valid?").
- Nobody reads another service's database.
- Notifications are fire-and-forget via events; they never block a core flow.
- Internal modules inside Core communicate through public module interfaces/events only, so they can be extracted later.

---

## 2. Feature → Service Mapping

Legend: **S2** Core · **S3** Billing · **S4** Notification/Audit · **S1** Gateway · **S0a/b/c** Web UIs (every feature has UI; frontends are listed only where they are the main deliverable) · **S5** Auth

### 2.1 Authentication & Authorization → S5 (Auth Service), enforced at S1 and in every service

| Feature | Service | Notes |
|---|---|---|
| Login / logout, password hashing (argon2id) | S5 | JWT access + rotating refresh |
| Session & device management, login history | S5 | |
| Role-based permissions, custom roles | S5 | Permission = `module.resource.action` |
| Module/action-level permissions, branch-scoped & own-data scopes | S5 (definition) + every service (enforcement via shared `@sc/auth`) | |
| Token verification, rate limiting | **S1** | |
| Password reset (SMS/email OTP) | S5 → S4 sends | |
| 2FA (TOTP) | S5 | **Moved to P2** (decision). Data model prepared now. |
| Platform roles (Super Admin, Platform Admin, Support) | S5 | Billing manager role deferred to P4 |
| **Guardian login** (OTP/password) | S5 guardian-access | Account created by staff or invite; guardian can only authenticate if linked |
| **Guardian–student allocation check**: token carries `linked_student_ids`; every read of student data is allowed only if the student is in that list | S5 issues claim; S2 people owns the link; S2/S3 enforce | Link changes emit `guardian.link.changed` → S5 refreshes claims and revokes stale tokens |
| Teacher scope check (teacher sees only assigned batches/students) | S2 people provides assignment; enforced in S2 | |
| Tenant-user management (create staff, assign roles/branch scope) | S5, UI in S0a | |

### 2.2 Tenant Management & Onboarding → S2 (`tenant-config`)

| Feature | Service | Notes |
|---|---|---|
| Coaching center registration | S2 tenant-config | Creates tenant + owner user |
| Individual tutor registration | S2 tenant-config | Tenant type = `solo_tutor` |
| Business profile (logo, banner, contact, address) | S2 tenant-config | Files in MinIO |
| Branch creation/management | S2 tenant-config | |
| Business model/type settings (class-based, subject-based, hybrid, online, multi-branch) | S2 tenant-config | Drives which UI modules show |
| Academic session & year configuration | S2 tenant-config / academic | Sessions live in `academic` |
| Operating days & holidays | S2 tenant-config | Used by scheduling |
| Medium, curriculum selection | S2 tenant-config | NCTB etc. |
| Default payment config & enrollment rules | S2 tenant-config (stores) → S3 (consumes) | Rules as JSON |
| Plan assignment (manual by platform admin) | S2 tenant-config | Real subscription billing is P4 |
| Platform admin: tenant list/suspend | S2 tenant-config | |
| Sandbox/demo tenant seeding | S2 tenant-config | Optional |

### 2.3 Academic Structure → S2 (`academic`)

| Feature | Service |
|---|---|
| Education levels, classes/grades | S2 academic |
| Groups/departments (Science/Commerce/Humanities) | S2 academic |
| Subjects; assign multiple subjects to a class | S2 academic |
| Courses (chapters/topics: structure only; content features in P2) | S2 academic |
| Batches: name/code, class, subjects, capacity, enrollment limit, start/end, status, fee reference, duplicate batch | S2 academic |
| Sections, classrooms | S2 academic |
| Class mode: online / offline / hybrid; one-to-one vs group | S2 academic |
| Batch timing definitions | S2 academic → used by scheduling |

### 2.4 Student Management & Enrollment → S2 (`people`)

| Feature | Service | Notes |
|---|---|---|
| Student profile, unique student ID, photo, DOB, institution, class/group | S2 people | Photo → MinIO |
| Guardian info, emergency contact, guardian–student link (multiple children) | S2 people (link record, source of truth) | Guardian login/credentials in S5; link verified on every access |
| Previous academic records | S2 people | |
| Student status (active/inactive/suspended/graduated/transferred) | S2 people | |
| Student list, search, filters, bulk operations | S2 people | |
| **CSV/Excel import** of students/teachers | S2 people | Async job via RabbitMQ |
| Enroll in program/class/subject/batch (multiple allowed) | S2 people | |
| Trial & temporary enrollment | S2 people | |
| Transfer between batches, withdrawal, re-enrollment | S2 people | Emits events → Billing adjusts |
| Enrollment approval workflow (**mandatory for all tenants**, incl. solo tutors; pending → approved/rejected, approver recorded, audit logged) | S2 people | Decision: no auto-approve in P1. Fees/invoices only start after approval. |
| Enrollment history | S2 people | |
| Admission/registration fee at enrollment | S2 people **triggers** → S3 creates invoice | Event `enrollment.approved` |
| Student profile dashboard (aggregates enrollments, attendance, dues) | **S1 BFF** aggregates S2 + S3 | |
| Capacity checks & waiting list (basic) | S2 people + academic | Full smart allocation is P4 |

### 2.5 Teacher Management → S2 (`people`)

| Feature | Service |
|---|---|
| Teacher profile (qualifications, specialization, experience, employment type, joining date, status) | S2 people |
| Assigned branches | S2 people |
| Assign teachers to subjects/courses/batches (multiple per batch) | S2 people (assignment) + academic |
| Availability hours | S2 people (data) → scheduling (check) |
| Substitute teacher assignment | S2 scheduling |
| Workload view (hours/week, batches) | S2 scheduling/people read model |
| *Not in P1:* compensation/salary, performance evaluation | (P3 / P2) |

### 2.6 Scheduling & Class Sessions → S2 (`scheduling`)

| Feature | Service | Notes |
|---|---|---|
| Recurring weekly schedules and one-time classes | S2 scheduling | Generates `class_sessions` |
| Classroom allocation | S2 scheduling | |
| Teacher + classroom conflict detection | S2 scheduling | App check + Postgres exclusion constraint |
| Class cancellation, rescheduling | S2 scheduling | Emits events → S4 notifies |
| Holiday handling | S2 scheduling | Reads holidays from tenant-config |
| Calendar views (daily/weekly/monthly) | S2 scheduling API, S0a UI | |
| Session completion: actual duration, topic covered, teacher remarks, announcement | S2 scheduling | |
| Online class link field (no video hosting in P1) | S2 scheduling | |
| *Not in P1:* automatic timetable generation, class notes upload (P2) | – | |

### 2.7 Attendance → S2 (`attendance`)

| Feature | Service | Notes |
|---|---|---|
| Manual attendance by teacher/staff (batch/session-wise) | S2 attendance | Present/absent/late/excused |
| Late arrival, early departure, absence reason | S2 attendance | |
| **QR attendance** (student QR, scanned on teacher's phone/PC browser) | S2 attendance | Browser camera scan in web app |
| Attendance correction request + approval | S2 attendance | |
| Teacher daily attendance & working hours (basic) | S2 attendance | Leave management → P2 |
| Attendance reports (by student/batch/date) | S2 attendance | |
| Absence notification to guardian | S2 emits `attendance.absent` → **S4** sends SMS/in-app | Tenant-configurable |
| Low-attendance alert | S2 attendance emits → S4 | Threshold in tenant-config |
| Monthly attendance summary | S2 job → S4 | |

### 2.8 Fee Configuration, Invoicing & Payments → S3 (Billing)

| Feature | Service | Notes |
|---|---|---|
| Fee plans: monthly, class-wise, subject-wise, batch-wise, one-time, installment, admission, exam, material, custom, free/scholarship | S3 fee-config | Rules as data (fee rule engine) |
| Fee per class/subject/batch/teacher/session | S3 fee-config | References Core IDs (no FK across DBs) |
| Discounts: student-specific, sibling, scholarship, promo | S3 discounts-waivers | Priority-ordered rules |
| Installment schedules, due dates, grace period, late charges | S3 invoicing | Scheduled jobs (BullMQ) |
| Fee assignment on enrollment (via event) | S3 invoicing | Consumes `enrollment.*` events |
| Monthly invoice generation (bulk, per tenant) | S3 invoicing | Background job |
| Manual invoice / custom fee | S3 invoicing | |
| Waivers & adjustments (with approval) | S3 discounts-waivers | Approval flow for sensitive ops |
| Record payments: cash, bank transfer, manual bKash/Nagad/Rocket (TrxID) | S3 payments | Manual verification queue |
| **SSLCommerz online payment** (init → redirect → IPN webhook → server-side validation) | S3 sslcommerz-adapter | Idempotent, signature/validation-API verified |
| Partial payments, payment allocation across invoices | S3 payments + ledger | |
| Refunds | S3 refunds | Approval + ledger reversal |
| Receipts & invoice PDF (Bangla-capable) | S3 receipts | Headless Chromium, stored in MinIO |
| Outstanding/overdue tracking | S3 invoicing | |
| Payment reminders, success notification | S3 emits events → **S4** | |
| Financial reports: daily/monthly collection, batch/subject revenue, student payment history, dues, discount & refund reports | S3 (queries/read views) | Excel/PDF export |
| Immutable ledger (append-only) | S3 ledger | |

### 2.9 Basic Dashboard → S1 (BFF) + S2 (`dashboard-read`) + S3

| Feature | Service |
|---|---|
| Owner dashboard: total/active students, new admissions, teachers, active batches, today's classes | S2 dashboard-read |
| Revenue this month, outstanding dues, collection trend | S3 (via BFF aggregation) |
| Attendance overview | S2 attendance |
| Teacher dashboard (today's classes, batches, student lists, attendance) | S2 via BFF |
| Student/guardian basic view (schedule, attendance, dues, receipts) | S2 + S3 via BFF |

### 2.10 Notifications (basic) → S4

| Feature | Service | Notes |
|---|---|---|
| In-app notifications | S4 (+ bell UI in S0a/S0b) | |
| SMS via aggregator (adapter interface) | S4 | Local dev: log/mock provider |
| Email | S4 | Mailpit in dev |
| Templates (Bangla/English) with variables | S4 | |
| Per-tenant notification preferences (which events, which channels) | S4 reads settings from S2 tenant-config | |
| Per-tenant SMS usage counter | S4 | For plan limits later |
| Events handled in P1: enrollment confirmation, class cancel/reschedule, absence alert, payment success, payment due reminder, low-attendance | S4 | |
| *Not in P1:* push, WhatsApp | – | |

### 2.11 Audit & Security → S4 (writer) + all services (emitters)

| Feature | Service |
|---|---|
| Audit log of sensitive operations (role changes, refunds, waivers, exports, login events, payment verification) | Emitted by S2/S3 → stored by **S4 audit-log-writer** |
| Audit log viewer (Owner/Admin) | S4 read API → S0a |
| Rate limiting, CORS, input validation, secure headers | S1 + each service |
| Tenant isolation (RLS) + automated cross-tenant tests | Every service (shared `@sc/tenancy`) |
| Data export permissions | S2/S3 permission checks |

### 2.12 Localization & Platform Basics → S0a/b/c + shared libs

| Feature | Service |
|---|---|
| Bangla/English UI switching | S0a/b/c (next-intl) |
| BDT currency formatting, BD phone validation, Asia/Dhaka timezone | S0a/b/c + `@sc/common` |
| Printable receipts (Bangla PDF) | S3 receipts |
| Responsive, mobile-first layouts, loading/error states, pagination, search/filter | S0a/b/c + list APIs in all services |

---

## 3. Feature Count by Service (Quick View)

| Service | Responsibility summary | Rough share of P1 work |
|---|---|---|
| S0a/b/c Frontends | Client admin panel, user portal, platform admin panel, i18n | ~35% |
| S1 Gateway/BFF | Edge + aggregation | ~5% |
| S5 Auth | Authn, RBAC, guardian access, sessions | ~8% |
| S2 Core | Tenant, academic, people, scheduling, attendance | ~30% |
| S3 Billing & Payments | Fee engine, invoices, ledger, SSLCommerz, receipts, reports | ~20% |
| S4 Notification & Audit | SMS/in-app/email, templates, audit | ~5% |

---

## 4. Event Contracts Between Services (P1)

| Event | Producer | Consumers |
|---|---|---|
| `tenant.created` | S2 | S3 (seed defaults), S4 (seed templates) |
| `enrollment.approved` / `.transferred` / `.withdrawn` | S2 | S3 (fees/invoices/adjustments), S4 |
| `student.created` | S2 | S4 (welcome), S3 (optional) |
| `session.cancelled` / `.rescheduled` | S2 | S4 |
| `attendance.absent` / `attendance.low_threshold` | S2 | S4 |
| `invoice.created` / `invoice.overdue` | S3 | S4 |
| `payment.completed` / `payment.failed` / `refund.completed` | S3 | S4, S2 (dashboard read model) |
| `audit.recorded` (any sensitive action) | S2, S3 | S4 |
| `settings.updated` | S2 | S3, S4 (cache invalidation) |

All events carry an envelope: `event_id`, `type`, `version`, `tenant_id`, `occurred_at`, `actor`, `payload`. Published through the transactional outbox.

---

## 5. Sync Calls Between Services (P1)

| Caller → Callee | Purpose |
|---|---|
| S1 → S5 | Token verification keys (JWKS, cached), refresh, permission lookup (cached in Redis) |
| S2/S3/S4 → S5 | Validate permissions/scopes via shared `@sc/auth` using JWT claims (no call per request); S5 only called for user lookup/management |
| S3 → S2 people | Validate enrollment, get student/guardian display info for invoices |
| S3 → S2 tenant-config | Read fee/enrollment settings (cached; invalidated by `settings.updated`) |
| S4 → S2 people/tenant-config | Resolve recipient phone/email and preferences (cached) |
| S1 BFF → S2, S3 | Dashboard aggregation (parallel, with timeouts) |

---

## 6. Suggested Build Order (inside Phase 1)

1. **Foundation:** monorepo, Docker Compose, shared libs (`@sc/tenancy`, `@sc/auth`, `@sc/events`, `@sc/common`), CI.
2. **S5 Auth Service + Core tenant-config** → registration, login, roles, branches, settings, guardian access.
3. **Core: academic** → classes, subjects, batches, classrooms.
4. **Core: people** → teachers, students, guardians, enrollment + CSV import.
5. **Core: scheduling → attendance** → schedules, conflict detection, manual + QR attendance.
6. **S4 worker** → events, SMS/in-app/email, audit (needed early to prove the event pipeline; start right after step 2 with a stub).
7. **S3 Billing** → fee config, invoices, manual payments, ledger, receipts; then **SSLCommerz** integration (sandbox).
8. **Dashboards + reports + export.**
9. **Hardening:** tenant-isolation test suite, load test of attendance and invoice-generation, Bangla PDF snapshot tests, pilot onboarding.

---

## 7. Explicitly Out of Phase 1

Exams/results, assignments, materials, feedback, forum, guardian-specific portal (guardians get a basic read-only view only), teacher salary, expense/accounting, subscription billing, public profiles/online admission, AI, push/WhatsApp, native mobile apps, auto-timetable, video hosting.

---

## 8. Decisions Confirmed (2026-11-04)

1. **Guardian login: yes in P1.** Guardian can only see students allocated to them (verified link, enforced via token claim + service-side check).
2. **2FA → Phase 2.**
3. **SMS provider: mock** (log + in-app) behind a provider interface; real aggregator chosen later.
4. **Enrollment approval required for all tenants.**
5. **Client admin panel is a separate app (S0a)**, distinct from the user portal (S0b) and our platform admin panel (S0c).
6. **Dedicated Auth Service (S5)** instead of an identity module inside Core.

## 9. Still Open
- Admin panel module visibility per business type (e.g. solo tutor sees a simplified panel): plan is to drive it from tenant-config feature flags.

## 10. Frontend Projects (revised 2026-11-04)

The three frontends are now **two independent projects** (own folder, deps, Dockerfile; call only the gateway):

| Project | Port | Audience | Replaces |
|---|---|---|---|
| `frontends/admin-panel` | 3100 | `/center` — Owner, Center Admin, Branch Manager, Academic Coordinator, Accounts, Receptionist · `/platform` — Platform admin / Support | S0a + S0c |
| `frontends/web-app` | 3200 | Public site + `/student`, `/teacher`, `/guardian` portals (mobile-first, PWA-ready) | S0b |

Everywhere above, "S0a" and "S0c" = admin-panel, "S0b" = web-app. Center and platform areas use different login realms and permission sets inside the admin-panel project; they can be split into their own project later if needed.
