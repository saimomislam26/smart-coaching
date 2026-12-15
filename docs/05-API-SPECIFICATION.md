# Phase 1 — API Specification

Status: Draft v1 · Date: 2026-11-04
Related: `03-PHASE1-FEATURES-AND-SERVICES.md`, `04-ER-DIAGRAM-AND-DB-SCHEMA.md`

> This is the **endpoint contract** for Phase 1. The machine-readable OpenAPI 3.1 files are generated from NestJS decorators (`@nestjs/swagger`) per service and aggregated at the gateway (`/api/docs`). Treat this doc as the design the code must conform to; a contract test compares the two in CI.

---

## 1. Global Conventions

| Topic | Rule |
|---|---|
| Base URL | `https://<host>/api/v1/...` (gateway); services mounted under: `/auth`, `/core` (no prefix for resources, see below), `/billing`, `/notify` |
| Auth | `Authorization: Bearer <JWT>` (15-min access token). Refresh via `/auth/refresh` (rotating refresh token, httpOnly cookie for web). |
| Tenant | Taken **only** from the JWT. Clients never send `tenant_id`. Platform admins may pass `X-Act-As-Tenant` (audited, support role only). |
| Permissions | Each endpoint lists the required permission key (`module.resource.action`) plus scope rule. |
| Content type | `application/json; charset=utf-8`; file uploads `multipart/form-data` |
| IDs | UUID strings. Dates `YYYY-MM-DD`, timestamps ISO-8601 UTC (`Z`). Money as string decimals `"1500.00"` (BDT). Phones normalized `+8801XXXXXXXXX`. |
| Pagination | `?page=1&limit=20` (max 100) → `{ "data": [...], "meta": { "page", "limit", "total" } }`. Large/streaming lists use `?cursor=`. |
| Filtering / sorting | `?q=` (search), `?status=`, `?sort=-created_at`, plus resource-specific filters |
| Errors | RFC 7807 `application/problem+json`: `{ "type", "title", "status", "detail", "code", "errors": [{field,message}], "request_id" }` |
| Idempotency | `Idempotency-Key` header **required** on payment-creating POSTs and recommended on other POSTs |
| Concurrency | `ETag`/`If-Match` on update endpoints for optimistic locking (409/412 on mismatch) |
| Rate limit | Gateway: per-IP and per-tenant; stricter on `/auth/login`, OTP, and payment endpoints. `429` with `Retry-After`. |
| Localization | `Accept-Language: bn|en` for messages; data stored as entered |
| Versioning | URL major version; additive changes only within a version |
| Tracing | `X-Request-Id` accepted/generated, returned, and propagated in events and logs |

Standard status codes: 200/201/204, 400 validation, 401 unauthenticated, 403 forbidden, 404, 409 conflict (e.g. schedule overlap, duplicate), 422 business-rule violation, 429, 5xx.

**Business error codes (examples):** `SCHEDULE_TEACHER_CONFLICT`, `SCHEDULE_ROOM_CONFLICT`, `BATCH_FULL`, `ENROLLMENT_NOT_APPROVED`, `DUPLICATE_PAYMENT_REF`, `INVOICE_ALREADY_PAID`, `APPROVAL_REQUIRED`, `GUARDIAN_NOT_LINKED`, `PLAN_LIMIT_REACHED`.

---

## 2. S1 — Gateway / BFF

Pure routing + aggregation. BFF endpoints (composed from S2/S3):

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/bff/owner-dashboard` | `dashboard.owner.read` | Students, admissions, teachers, batches, today's classes (S2) + revenue, dues (S3) |
| GET | `/bff/accounts-dashboard` | `dashboard.finance.read` | Collections, dues, overdue (S3) |
| GET | `/bff/teacher-dashboard` | `dashboard.teacher.read` | Today's sessions, my batches, pending attendance |
| GET | `/bff/students/{id}/overview` | `students.profile.read` (+ scope) | Profile, enrollments, attendance %, invoices/dues, upcoming classes |
| GET | `/bff/me/home` | (any authenticated) | Role-specific home payload for portal (student/guardian/teacher) |
| GET | `/bff/guardian/children` | `guardian.children.read` | Linked children with quick status (attendance, dues) |
| GET | `/health`, `/ready` | public | Health checks |
| GET | `/api/docs` | staging only | Aggregated Swagger UI |

---

## 3. S5 — Auth Service (`/api/v1/auth`)

### 3.1 Authentication (public unless noted)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/login` | public | `{ identifier (phone/email), password, tenant_slug? }` → `{ access_token, user, expires_in }` + refresh cookie. Lockout after N failures. |
| POST | `/auth/refresh` | refresh token | Rotate refresh token; reuse of an old token revokes the whole family |
| POST | `/auth/logout` | user | Revoke current session |
| POST | `/auth/logout-all` | user | Revoke all my sessions |
| POST | `/auth/password/forgot` | public | `{ identifier }` → sends OTP via S4 (always 202, no user enumeration) |
| POST | `/auth/password/reset` | public | `{ identifier, otp, new_password }` |
| POST | `/auth/password/change` | user | `{ current_password, new_password }` |
| POST | `/auth/invite/accept` | public | `{ token/otp, password }` – staff/teacher/guardian first login |
| GET | `/auth/me` | user | Profile, roles, effective permissions, branch scope, linked students |
| GET | `/auth/me/sessions` | user | My active sessions/devices |
| DELETE | `/auth/me/sessions/{id}` | user | Revoke a device |
| GET | `/auth/me/login-history` | user | My recent logins |
| GET | `/.well-known/jwks.json` | public | Public keys for other services to verify JWTs |

(2FA endpoints `/auth/2fa/*` are reserved for Phase 2.)

### 3.2 Tenant user & role management

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/auth/users` | `users.user.read` | List tenant users (filter: type, role, status, branch) |
| POST | `/auth/users` | `users.user.create` | Create staff user + role assignment, sends invite |
| GET/PATCH | `/auth/users/{id}` | `users.user.read/update` | View/update user |
| POST | `/auth/users/{id}/suspend` · `/activate` | `users.user.update` | Suspend/activate, revokes sessions |
| POST | `/auth/users/{id}/reset-password` | `users.user.update` | Admin-triggered reset invite |
| PUT | `/auth/users/{id}/roles` | `users.role.assign` | Replace role assignments `[{role_id, scope_type, branch_id?}]` |
| GET | `/auth/roles` | `users.role.read` | Roles (system + custom) |
| POST | `/auth/roles` | `users.role.create` | Create custom role `{name, permission_keys[]}` |
| PATCH/DELETE | `/auth/roles/{id}` | `users.role.update/delete` | System roles are read-only; role in use cannot be deleted |
| GET | `/auth/permissions` | `users.role.read` | Permission catalog grouped by module |
| GET | `/auth/login-history` | `users.audit.read` | Tenant-wide login history |
| GET | `/auth/sessions` | `users.audit.read` | Active sessions in the tenant, with revoke |

### 3.3 Guardian access

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | `/auth/guardians/{guardianId}/account` | `guardians.account.create` | Create login for a guardian (invite by SMS) |
| GET | `/auth/guardians/{userId}/linked-students` | `guardians.account.read` | Verified links (projection) |
| *(internal)* | event `guardian.link.changed` | – | Updates projection and refreshes/revokes tokens |

### 3.4 Platform (S0c) — platform roles only

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/auth/platform/users` | `platform.user.read/create` | Platform staff |
| POST | `/auth/platform/impersonate` | `platform.support.impersonate` | Time-boxed, read-only, always audited |

### 3.5 Internal (service-to-service, mTLS/service token)

| Method | Path | Description |
|---|---|---|
| POST | `/internal/auth/users` | Core asks Auth to create a user for new owner/teacher/student/guardian profile |
| POST | `/internal/auth/users/{id}/revoke-sessions` | Revoke on suspension |

---

## 4. S2 — Core Service (`/api/v1/...`)

### 4.1 Tenant & Configuration

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | `/tenants/register` | public (rate-limited) | Register a center/solo tutor: org data + owner account → tenant (status `pending`/`active` per platform policy) |
| GET | `/tenant` | `tenant.profile.read` | Current tenant profile |
| PATCH | `/tenant` | `tenant.profile.update` | Name, contact, address, mediums, curricula, business models |
| POST | `/tenant/logo` · `/tenant/banner` | `tenant.profile.update` | Upload brand images |
| GET/POST | `/branches` | `tenant.branch.read/create` | List/create branches (limit by plan) |
| GET/PATCH/DELETE | `/branches/{id}` | `tenant.branch.*` | Branch CRUD (soft delete) |
| GET | `/settings` | `tenant.settings.read` | All settings |
| GET/PUT | `/settings/{key}` | `tenant.settings.read/update` | e.g. `enrollment.rules`, `attendance.rules`, `notifications.preferences`, `features.flags`, `numbering.formats`. JSON-schema validated; bumps `version`, emits `settings.updated`. |
| GET/PUT | `/operating-days` | `tenant.settings.*` | Weekly open days/hours per branch |
| GET/POST/DELETE | `/holidays` | `tenant.settings.*` | Holiday calendar |
| GET/POST/PATCH | `/academic-sessions` | `academic.session.*` | Sessions; `POST /academic-sessions/{id}/set-current` |
| GET | `/audit-logs` | `audit.log.read` | Proxy to S4 audit API |

**Platform admin (S0c):**

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/platform/tenants` | `platform.tenant.read` | List/search tenants |
| GET | `/platform/tenants/{id}` | `platform.tenant.read` | Tenant detail & usage (students, teachers, SMS) |
| POST | `/platform/tenants/{id}/approve` · `/suspend` · `/reactivate` | `platform.tenant.update` | Status change → events |
| PUT | `/platform/tenants/{id}/plan` | `platform.tenant.update` | Manual plan assignment + limits |
| GET | `/platform/stats` | `platform.stats.read` | Counts, growth |

### 4.2 Academic Structure

| Resource | Endpoints | Permission prefix |
|---|---|---|
| Education levels | `GET/POST /education-levels`, `PATCH/DELETE /education-levels/{id}` | `academic.level.*` |
| Classes | `GET/POST /classes`, `GET/PATCH/DELETE /classes/{id}`, `PUT /classes/{id}/subjects` (assign many subjects) | `academic.class.*` |
| Groups | `GET/POST /groups`, `PATCH/DELETE /groups/{id}` | `academic.group.*` |
| Subjects | `GET/POST /subjects`, `PATCH/DELETE /subjects/{id}` | `academic.subject.*` |
| Courses | `GET/POST /courses`, `PATCH/DELETE /courses/{id}` | `academic.course.*` |
| Classrooms | `GET/POST /branches/{id}/classrooms`, `PATCH/DELETE /classrooms/{id}` | `academic.classroom.*` |
| Batches | `GET/POST /batches`, `GET/PATCH/DELETE /batches/{id}` | `academic.batch.*` |
| | `POST /batches/{id}/duplicate` — clone config (name/code/dates overridable) | `academic.batch.create` |
| | `POST /batches/{id}/status` `{status}` — open/running/completed/cancelled | `academic.batch.update` |
| | `PUT /batches/{id}/subjects` · `PUT /batches/{id}/teachers` | `academic.batch.update` |
| | `GET /batches/{id}/students` (roster) · `GET /batches/{id}/capacity` | `academic.batch.read` |

List filters for batches: `branch_id, class_id, session_id, subject_id, teacher_id, status, mode, q`.

### 4.3 Students, Guardians, Teachers

| Method | Path | Permission / scope | Description |
|---|---|---|---|
| GET | `/students` | `students.profile.read` (teacher: only own batches; guardian: linked only) | Search/filter: `q, status, class_id, batch_id, branch_id, guardian_phone` |
| POST | `/students` | `students.profile.create` | Create; generates `student_code` + QR token; optional create guardian inline |
| GET | `/students/{id}` | `students.profile.read` + scope | Profile |
| PATCH | `/students/{id}` | `students.profile.update` | Update |
| DELETE | `/students/{id}` | `students.profile.delete` | Soft delete |
| POST | `/students/{id}/status` | `students.profile.update` | active/inactive/suspended/graduated/transferred (+audit) |
| POST | `/students/{id}/photo` | `students.profile.update` | Upload photo |
| GET | `/students/{id}/qr` | `students.profile.read` | QR image/PDF ID-card data |
| GET | `/students/{id}/enrollments` · `/attendance` · `/invoices`(proxy S3) | respective read perms | Tabs of profile dashboard |
| GET/POST/PATCH | `/students/{id}/guardians` | `students.guardian.*` | Link/unlink guardians (`relation`, `is_primary`); emits `guardian.link.changed` |
| POST | `/students/import` | `students.profile.import` | Upload CSV/XLSX → async job; returns `job_id` |
| GET | `/import-jobs/{id}` | same | Status + error report download |
| GET | `/students/export` | `students.profile.export` | Async export (audited) |
| POST | `/students/bulk` | `students.profile.update` | Bulk status change / bulk enroll |
| GET/POST | `/guardians` · `GET/PATCH /guardians/{id}` | `students.guardian.*` | Guardian records |
| GET | `/guardian/children` | `guardian.children.read` | Guardian-self endpoint: only linked students |
| GET/POST | `/teachers` · `GET/PATCH/DELETE /teachers/{id}` | `teachers.profile.*` | CRUD; create can also create login invite |
| PUT | `/teachers/{id}/subjects` · `/branches` · `/availability` | `teachers.profile.update` | Assignments & availability |
| GET | `/teachers/{id}/workload` | `teachers.profile.read` | Hours/week, batches, sessions |
| GET | `/teachers/{id}/schedule` | `teachers.profile.read` / own | Teacher's calendar |
| POST | `/teachers/import` | `teachers.profile.import` | CSV import |

### 4.4 Enrollment (approval always required)

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | `/enrollments` | `enrollment.request.create` | `{student_id, batch_id, subject_id?, kind: regular|trial|temporary, start_date, end_date?, package_code?}` → `pending`. Checks capacity (else `BATCH_FULL` → offer waiting list) and duplicates. |
| GET | `/enrollments` | `enrollment.request.read` | Filters: `status, batch_id, student_id, branch_id, date` |
| GET | `/enrollments/{id}` | same | Detail + history |
| POST | `/enrollments/{id}/approve` | `enrollment.request.approve` | → `approved/active`; emits `enrollment.approved` (Billing creates fee assignment & first invoice) |
| POST | `/enrollments/{id}/reject` | `enrollment.request.approve` | `{reason}` |
| POST | `/enrollments/{id}/transfer` | `enrollment.request.approve` | `{to_batch_id, effective_date}` → creates new pending/approved enrollment, closes old; emits `enrollment.transferred` |
| POST | `/enrollments/{id}/withdraw` | `enrollment.request.update` | `{effective_date, reason}` → `enrollment.withdrawn` |
| POST | `/enrollments/{id}/re-enroll` | `enrollment.request.create` | Creates a new request linked to history |
| GET/POST/DELETE | `/batches/{id}/waiting-list` | `enrollment.waitlist.*` | Waiting list; `POST .../promote/{studentId}` creates enrollment request |

### 4.5 Scheduling

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/batches/{id}/schedule-rules` | `schedule.rule.read/create` | Weekly recurring rules (teacher, room, time, validity) |
| PATCH/DELETE | `/schedule-rules/{id}` | `schedule.rule.update/delete` | |
| POST | `/schedule-rules/{id}/generate` | `schedule.session.create` | Materialize sessions for a date range (skips holidays) |
| POST | `/schedule/check-conflicts` | `schedule.session.read` | Dry-run: `{teacher_id, classroom_id, starts_at, ends_at}` → conflicts list |
| GET | `/sessions` | `schedule.session.read` (teacher: own) | Calendar feed: `from, to, branch_id, batch_id, teacher_id, classroom_id, status` |
| POST | `/sessions` | `schedule.session.create` | One-time class; `409 SCHEDULE_*_CONFLICT` on overlap |
| GET/PATCH | `/sessions/{id}` | `schedule.session.read/update` | Update time/room/teacher (re-checks conflicts) |
| POST | `/sessions/{id}/cancel` | `schedule.session.update` | `{reason}` → `session.cancelled` |
| POST | `/sessions/{id}/reschedule` | `schedule.session.update` | `{starts_at, ends_at, classroom_id?}` → `session.rescheduled` |
| POST | `/sessions/{id}/substitute` | `schedule.session.update` | `{teacher_id}`; `GET /sessions/{id}/substitute-suggestions` lists free qualified teachers |
| POST | `/sessions/{id}/complete` | `schedule.session.complete` (assigned teacher) | `{actual_start, actual_end, topic_covered, teacher_remarks, announcement}` |
| GET | `/calendar` | `schedule.session.read` | `view=day|week|month` aggregate with holidays |
| GET | `/me/schedule` | any (student/guardian/teacher) | Role-scoped schedule |

### 4.6 Attendance

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/sessions/{id}/attendance` | `attendance.record.read` (teacher: assigned) | Roster with current marks |
| PUT | `/sessions/{id}/attendance` | `attendance.record.create` | Bulk mark `[ {student_id, status, arrived_at?, left_at?, absence_reason?} ]`; emits `attendance.absent` per absent student (respecting tenant rules) |
| POST | `/sessions/{id}/attendance/qr` | `attendance.record.create` | `{qr_token}` → marks present/late (late threshold from `attendance.rules`); `409` if not enrolled |
| PATCH | `/attendance/{id}` | `attendance.record.update` | Direct edit (within edit window / admin) |
| POST | `/attendance/{id}/corrections` | `attendance.correction.create` | Request correction |
| GET | `/attendance/corrections` | `attendance.correction.read` | Pending queue |
| POST | `/attendance/corrections/{id}/approve` · `/reject` | `attendance.correction.approve` | |
| GET | `/students/{id}/attendance` | scope-checked | History + percentage `?from&to&batch_id` |
| GET | `/attendance/reports/batch` | `attendance.report.read` | `batch_id, from, to` summary matrix |
| GET | `/attendance/reports/low-attendance` | `attendance.report.read` | Students under threshold |
| GET | `/attendance/reports/export` | `attendance.report.export` | XLSX/PDF (audited) |
| POST | `/teacher-attendance/check-in` · `/check-out` | `teachers.attendance.create` / own | |
| GET/PUT | `/teacher-attendance` | `teachers.attendance.read/update` | Daily sheet |
| GET/POST | `/teacher-leaves` · `POST /teacher-leaves/{id}/approve` | `teachers.leave.*` | Basic leave |
| GET | `/teacher-attendance/report` | `teachers.attendance.read` | Monthly working hours |

### 4.7 Dashboard & Reporting (Core side)

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/dashboard/summary` | `dashboard.owner.read` | Total/active students, new admissions (period), teachers, active batches, today's classes |
| GET | `/dashboard/enrollment-trend` | `dashboard.owner.read` | Monthly admissions series |
| GET | `/dashboard/attendance-overview` | `dashboard.owner.read` | Attendance % by day/batch |
| GET | `/dashboard/teacher-today` | `dashboard.teacher.read` | Teacher's classes today with attendance status |
| GET | `/reports/students` · `/reports/enrollments` | `reports.student.read` | Tabular reports with export |

### 4.8 Files

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | `/files` | authenticated | Upload (type/size validated, virus scan hook) → `{file_id}` |
| GET | `/files/{id}/url` | scope-checked | Short-lived signed URL |

### 4.9 Internal endpoints (service-to-service)

| Method | Path | Caller | Description |
|---|---|---|---|
| GET | `/internal/enrollments/{id}` | S3 | Enrollment validity/details |
| GET | `/internal/students/{id}` | S3, S4 | Display info + contacts |
| GET | `/internal/tenants/{id}/settings/{key}` | S3, S4 | Cached read |
| POST | `/internal/students/lookup` | S4 | Batch contact lookup |

---

## 5. S3 — Billing & Payments (`/api/v1/billing`)

### 5.1 Fee Configuration

| Method | Path | Permission | Description |
|---|---|---|---|
| GET/POST | `/billing/fee-plans` | `fees.plan.read/create` | Fee plans (model, amount, cycle, due day, grace, late fee, installment template) |
| GET/PATCH/DELETE | `/billing/fee-plans/{id}` | `fees.plan.*` | |
| PUT | `/billing/fee-plans/{id}/rules` | `fees.plan.update` | Price overrides per class/subject/batch/teacher/session |
| POST | `/billing/fee-plans/{id}/preview` | `fees.plan.read` | Dry-run price calc for `{student_id, enrollment}` incl. discounts |
| GET/POST/PATCH | `/billing/discount-rules` | `fees.discount.*` | Sibling/scholarship/promo/etc. |
| GET/POST/DELETE | `/billing/students/{id}/discounts` | `fees.discount.assign` | Student-specific discounts (approval if over threshold) |
| GET | `/billing/fee-assignments` · `PATCH /billing/fee-assignments/{id}` | `fees.assignment.*` | View, pause/end, change plan |
| POST | `/billing/fee-assignments` | `fees.assignment.create` | Manual assignment (e.g. custom package) |

### 5.2 Invoices

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/billing/invoices` | `fees.invoice.read` (guardian/student: own, via scope) | Filters: `student_id, status, from, to, branch_id, batch_id, overdue=true` |
| POST | `/billing/invoices` | `fees.invoice.create` | Manual/custom invoice (admission, exam, material, custom items) |
| GET | `/billing/invoices/{id}` | `fees.invoice.read` | With items, installments, payments |
| POST | `/billing/invoices/{id}/void` | `fees.invoice.void` (approval) | Reversal in ledger |
| GET | `/billing/invoices/{id}/pdf` | `fees.invoice.read` | Bangla-capable PDF (signed URL) |
| POST | `/billing/invoices/generate` | `fees.invoice.generate` | Trigger monthly generation for `{period}`; async job, idempotent |
| GET | `/billing/jobs/{id}` | `fees.invoice.generate` | Job progress |
| POST | `/billing/invoices/{id}/installments` | `fees.invoice.update` | Define custom installment schedule |
| POST | `/billing/invoices/{id}/waive` | `fees.waiver.request` | Creates waiver → approval |
| POST | `/billing/invoices/{id}/adjust` | `fees.invoice.update` | Adjustment line (audited) |
| POST | `/billing/reminders/send` | `fees.reminder.send` | Manual dues reminder `{invoice_ids|filters}` → events to S4 |

### 5.3 Payments

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | `/billing/payments` | `fees.payment.create` | **Counter/manual payment:** `{student_id, method, amount, transaction_ref?, allocations:[{invoice_id, amount}]}` (header `Idempotency-Key`). Cash → `completed`; bKash/Nagad/Rocket/bank manual → `pending_verification` |
| GET | `/billing/payments` | `fees.payment.read` | Filters: `student_id, method, status, from, to, received_by` |
| GET | `/billing/payments/{id}` | `fees.payment.read` | |
| POST | `/billing/payments/{id}/verify` | `fees.payment.verify` | Approve manual TrxID payment → `completed` (ledger + receipt + events). Self-verification of own entry blocked. |
| POST | `/billing/payments/{id}/reject` | `fees.payment.verify` | `{reason}` |
| GET | `/billing/payments/pending-verification` | `fees.payment.verify` | Verification queue |
| GET | `/billing/payments/{id}/receipt` | `fees.payment.read` | PDF receipt |
| POST | `/billing/refunds` | `fees.refund.request` | `{payment_id, amount, reason}` → approval |
| GET | `/billing/refunds` · `POST /billing/refunds/{id}/approve` · `/reject` | `fees.refund.approve` | Owner/designated approver |
| GET | `/billing/approvals` | `fees.approval.read` | Pending sensitive operations |
| POST | `/billing/approvals/{id}/approve` · `/reject` | `fees.approval.decide` | |

### 5.4 Online Payment — SSLCommerz

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/billing/online-payments/initiate` | `fees.payment.pay` (student/guardian/staff) | `{invoice_ids[], amount?}` → creates `payments(initiated)` + `gateway_transactions`, calls SSLCommerz session API, returns `{gateway_url}` |
| POST | `/billing/webhooks/sslcommerz/ipn` | public, **verified** | IPN receiver. Validates by calling SSLCommerz **validation API** (`val_id`, amount, currency, `tran_id`), never trusts payload alone. Idempotent on `tran_id`. |
| GET/POST | `/billing/online-payments/success` · `/fail` · `/cancel` | public redirect targets | Browser return URLs; show status only; state change comes from IPN/validation |
| GET | `/billing/online-payments/{tranId}/status` | user | Poll status; on demand re-validation |
| POST | `/billing/online-payments/{tranId}/reconcile` | `fees.payment.verify` | Force re-validation against gateway |

Gateway adapter interface (internal): `PaymentGateway { initiate(), validate(), refund(), parseIpn() }` — SSLCommerz first; other providers added later without touching payment flow.

### 5.5 Reports (all support `?format=json|xlsx|pdf`; export is permission-gated & audited)

| Method | Path | Permission |
|---|---|---|
| GET | `/billing/reports/daily-collection` | `fees.report.read` |
| GET | `/billing/reports/monthly-collection` | `fees.report.read` |
| GET | `/billing/reports/batch-revenue` · `/subject-revenue` | `fees.report.read` |
| GET | `/billing/reports/student-ledger/{studentId}` | `fees.report.read` / own |
| GET | `/billing/reports/outstanding` · `/overdue` | `fees.report.read` |
| GET | `/billing/reports/discounts` · `/refunds` · `/waivers` | `fees.report.read` |
| GET | `/billing/reports/cash-summary` | `fees.report.read` (collection by method / received_by) |
| GET | `/billing/dashboard/summary` | `dashboard.finance.read` | Month revenue, dues, overdue, trend |

### 5.6 Portal endpoints (student/guardian self-service)

| Method | Path | Rule |
|---|---|---|
| GET | `/billing/me/invoices` · `/me/payments` · `/me/dues` | Student: own. Guardian: only `linked_student_ids` with `can_view_fees=true`; else `403 GUARDIAN_NOT_LINKED` |
| GET | `/billing/me/receipts/{paymentId}` | Same rule |

### 5.7 Internal

| Method | Path | Description |
|---|---|---|
| (event consumers) | `enrollment.approved/transferred/withdrawn`, `student.updated` | Build projections, create fee assignments/invoices, adjust |
| GET | `/internal/billing/students/{id}/balance` | Dues for BFF/Core dashboards |

---

## 6. S4 — Notification & Audit (`/api/v1/notify`)

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/notify/inbox` | authenticated | My in-app notifications (`unread=true`, paging) |
| GET | `/notify/inbox/unread-count` | authenticated | Badge count |
| POST | `/notify/inbox/{id}/read` · `/read-all` | authenticated | |
| GET | `/notify/templates` | `notify.template.read` | System + tenant overrides |
| PUT | `/notify/templates/{eventType}/{channel}/{locale}` | `notify.template.update` | Tenant override; variables validated |
| POST | `/notify/templates/preview` | `notify.template.read` | Render with sample data |
| GET | `/notify/logs` | `notify.log.read` | Sent notifications w/ status; filters: channel, status, date, recipient |
| GET | `/notify/usage` | `notify.usage.read` | SMS segments this month vs plan limit |
| POST | `/notify/announcements` | `notify.announcement.create` | Manual SMS/in-app to a batch/class/all guardians (rate-limited, metered) |
| GET | `/audit/logs` | `audit.log.read` | Filters: `actor_id, action, entity_type, entity_id, from, to` |
| GET | `/audit/logs/{id}` | `audit.log.read` | Detail with before/after |
| GET | `/audit/logs/export` | `audit.log.export` | Async export (itself audited) |

Per-tenant preferences (which events → which channels → which recipients) live in Core `settings/notifications.preferences`; S4 reads them.

SMS provider interface: `SmsProvider { send(to, text, senderId) → {messageId} }`; **MockSmsProvider** (Phase 1) writes to `delivery_attempts` + dev console and marks `delivered`.

---

## 7. Event Catalog (AsyncAPI summary)

> **Transport revised (2026-11-04):** no RabbitMQ. Each producer delivers events as HMAC-signed HTTP `POST /internal/events` to subscribers from its own outbox (see `02-MICROSERVICES-ARCHITECTURE.md` §12). The envelope and event names below are unchanged. Internal service APIs listed under each service are likewise signed (`x-internal-caller/ts/sig`).

Envelope: `{ event_id, type, version, tenant_id, occurred_at, actor: {id,type}, request_id, payload }`. Exchange `sc.events` (topic), routing key = `type`. DLQ per consumer.

| Event | Producer | Key payload | Consumers |
|---|---|---|---|
| `tenant.created` / `.approved` / `.suspended` / `.plan_changed` | core | tenant_id, plan | auth, billing, notify |
| `settings.updated` | core | key, version | billing, notify |
| `user.created` / `user.invite_requested` / `auth.otp_requested` | auth | user_id, channel, otp(ephemeral) | notify |
| `student.created` / `.updated` | core | student summary, contacts | billing, notify |
| `guardian.link.changed` | core | guardian_id, student_id, active | auth, notify |
| `teacher.created` / `.updated` | core | teacher summary | notify |
| `enrollment.requested` | core | enrollment | notify (alert approvers) |
| `enrollment.approved` | core | enrollment, batch, class, subject, teacher, kind, dates, package | billing, notify |
| `enrollment.rejected` / `.withdrawn` / `.transferred` | core | enrollment, effective_date | billing, notify |
| `session.cancelled` / `.rescheduled` / `.substituted` | core | session, batch_id | notify |
| `attendance.absent` | core | student_id, session_id, batch | notify |
| `attendance.low_threshold` | core | student_id, percent | notify |
| `invoice.created` / `.overdue` / `.reminder_due` | billing | invoice summary | notify |
| `payment.initiated` / `.completed` / `.failed` / `.verification_requested` | billing | payment summary | notify, core(dashboard) |
| `refund.requested` / `.completed` | billing | refund | notify |
| `audit.recorded` | any | action, entity, before/after | notify (audit writer) |

Event schemas are TypeScript types + JSON Schema in the shared `@sc/events` package; consumers validate on receipt; breaking change = new `version`.

---

## 8. Permission Key Catalog (Phase 1, abbreviated)

`tenant.{profile,branch,settings}.{read,create,update,delete}` · `users.{user,role}.{read,create,update,delete,assign}` · `users.audit.read` · `academic.{level,class,group,subject,course,classroom,batch,session}.{read,create,update,delete}` · `students.{profile,guardian}.{read,create,update,delete,import,export}` · `teachers.{profile,attendance,leave}.*` · `enrollment.{request,waitlist}.{read,create,update,approve}` · `schedule.{rule,session}.{read,create,update,delete,complete}` · `attendance.{record,correction,report}.{read,create,update,approve,export}` · `fees.{plan,discount,assignment,invoice,payment,refund,waiver,approval,report,reminder}.*` incl. `fees.payment.verify`, `fees.payment.pay`, `fees.invoice.generate`, `fees.invoice.void` · `dashboard.{owner,finance,teacher}.read` · `notify.{template,log,usage,announcement}.*` · `audit.log.{read,export}` · `platform.{tenant,user,stats,support}.*` · `guardian.children.read`.

The full matrix per role is seeded from `packages/auth/seed/permissions.ts` and mirrors the table in `01-PROJECT-PLAN.md §4`.

---

## 9. Security Rules Applied Across Endpoints

1. JWT verified at gateway **and** again in each service (defense in depth).
2. Tenant from token only; DB `app.tenant_id` set per request; RLS on.
3. Scope filters applied in queries, not just controllers: **teacher → own batches**, **branch manager → own branch**, **guardian → `linked_student_ids`**, **student → self**.
4. Sensitive operations (refund, waiver, payment verify, void, exports, role changes) → approval where configured + `audit.recorded`.
5. Payment endpoints: idempotency keys, amount recomputed server-side, gateway validation before completion, webhook source verification, rate limits.
6. Input validation via DTO schemas (class-validator / zod); BD phone normalization; file type/size checks; output encoding.
7. No PII in logs; OTPs and tokens stored hashed.
