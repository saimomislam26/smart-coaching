# Smart Coaching — API Reference (implemented endpoints)

> Generated from `docs/api/endpoints.mjs` by `node scripts/gen-api-docs.mjs` — **edit the source, not this file.**
> Postman: import `smart-coaching.postman_collection.json` + `smart-coaching.postman_environment.json` (run **Login** first; it stores the token).

- All client calls go through the **gateway**: `http://localhost:4100/api/v1/...` (variable `{{baseUrl}}`).
- Authenticated calls need `Authorization: Bearer <access_token>` (15-minute token from login). The refresh token is an httpOnly cookie `sc_refresh`.
- JSON in, JSON out. Lists are paged: `?page=1&limit=20` → `{ "data": [...], "meta": { "page", "limit", "total", "has_more" } }`. To keep big lists fast, `total` stops at 10,000 (`meta.total_capped: true` means "10,000 or more"), and paging deeper than 10,000 rows returns `422 PAGE_TOO_DEEP` — narrow the list with `q` or a filter instead. The web screens show 10 rows a page (5 in short side lists).
- Rate limits: 300 req/min general, 10 req/min on login/refresh/password/invite → `429` + `Retry-After`.

Shell variables used below: `BASE=http://localhost:4100`, `AUTH_URL=http://localhost:4101`, `TOKEN=<access_token>`.

## Error format (all errors)

```json
{
  "type": "https://smartcoaching.local/errors/<code-lowercase>",
  "title": "Human readable message",
  "status": 401,
  "code": "INVALID_CREDENTIALS",
  "request_id": "uuid"
}
```

| HTTP | Codes | Meaning |
|---|---|---|
| 400 | VALIDATION_ERROR / INVALID_OTP | Body failed validation or the OTP is wrong/expired |
| 401 | UNAUTHENTICATED, INVALID_TOKEN, INVALID_CREDENTIALS, INVALID_REFRESH_TOKEN, REFRESH_REUSE_DETECTED, SESSION_REVOKED | Missing/invalid token or credentials |
| 403 | FORBIDDEN, GUARDIAN_NOT_LINKED, PRIVILEGE_ESCALATION, ROLE_READ_ONLY, TENANT_ONLY, PLATFORM_ONLY, TENANT_SUSPENDED, TENANT_PENDING, ACCOUNT_INACTIVE, BRANCH_LIMIT, PLAN_LIMIT_REACHED (a number of the plan is used up), PLAN_FEATURE_UNAVAILABLE (the plan does not include it) | Not allowed |
| 404 | NOT_FOUND | Missing — also returned for other centers’ data |
| 409 | SCHEDULE_CONFLICT (a teacher or room is already booked), TENANT_REQUIRED, USER_EXISTS, ROLE_EXISTS, ROLE_IN_USE, SLUG_TAKEN, BRANCH_CODE_EXISTS, VERSION_CONFLICT, LEVEL/GROUP/SUBJECT/COURSE/CLASS/CLASSROOM/BATCH_*_EXISTS, *_IN_USE, STUDENT_HAS_ENROLLMENTS, ENROLLMENT_EXISTS, BATCH_FULL, ALREADY_WAITING | Conflict |
| 422 | WEAK_PASSWORD, INVALID_PERMISSION, LAST_OWNER, CANNOT_SUSPEND_SELF, INVALID_SETTING, MAIN_BRANCH, INVALID_TRANSITION, INVALID_PLAN, INVALID_STATUS_CHANGE, BATCH_NOT_OPEN, STUDENT_NOT_ACTIVE, MAX_BATCHES_REACHED, WAITLIST_DISABLED, VALIDATION_ERROR | Business rule (`errors[]` lists field problems for INVALID_SETTING) |
| 423 | ACCOUNT_LOCKED | 5 wrong passwords → locked 15 min |
| 429 | RATE_LIMITED | Too many requests (see Retry-After) |
| 502/504 | UPSTREAM_UNAVAILABLE / UPSTREAM_TIMEOUT | A backend service is down/slow |

## Demo accounts (dev only)

| Who | Login | Password |
|---|---|---|
| Student | 01700000003 | Demo12345 |
| Teacher | 01700000002 | Demo12345 |
| Guardian | 01700000004 | Demo12345 |
| Center owner | 01700000001 | Demo12345 |
| Platform admin | admin@smartcoaching.local | Admin12345 |

## Index

| Method | URL | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/login` | public | Login |
| POST | `/auth/refresh` | public | Refresh token |
| POST | `/auth/logout` | login | Logout (this device) |
| POST | `/auth/logout-all` | login | Logout everywhere |
| GET | `/auth/me/centers` | login | My centers |
| POST | `/auth/switch` | login | Switch center |
| GET | `/auth/me` | login | Me (profile + permissions) |
| POST | `/auth/password/forgot` | public | Forgot password (send code) |
| POST | `/auth/password/reset` | public | Reset password with code |
| POST | `/auth/invite/accept` | public | Accept invite |
| POST | `/auth/password/change` | login | Change my password |
| GET | `/auth/permissions` | users.role.read | Permission catalog |
| GET | `/auth/roles` | users.role.read | List roles |
| POST | `/auth/roles` | users.role.create | Create custom role |
| PATCH | `/auth/roles/{{customRoleId}}` | users.role.update | Update custom role |
| DELETE | `/auth/roles/{{customRoleId}}` | users.role.delete | Delete custom role |
| GET | `/auth/users` | users.user.read | List users |
| POST | `/auth/users` | users.user.create | Create (invite) staff or teacher |
| GET | `/auth/users/{{userId}}` | users.user.read | Get user |
| PATCH | `/auth/users/{{userId}}` | users.user.update | Update user |
| POST | `/auth/users/{{userId}}/suspend` | users.user.update | Suspend user |
| POST | `/auth/users/{{userId}}/activate` | users.user.update | Activate user |
| POST | `/auth/users/{{userId}}/reset-password` | users.user.update | Admin-trigger password reset |
| PUT | `/auth/users/{{userId}}/roles` | users.role.assign | Replace user roles |
| GET | `/auth/me/sessions` | login | My sessions |
| DELETE | `/auth/me/sessions/{{sessionId}}` | login | Sign out one of my devices |
| GET | `/auth/me/login-history` | login | My login history |
| GET | `/auth/login-history` | users.audit.read | Center login history (admin) |
| GET | `/auth/sessions` | users.audit.read | Center active sessions (admin) |
| DELETE | `/auth/sessions/{{sessionId}}` | users.audit.read + users.user.update | Revoke a center session (admin) |
| GET | `/dashboard` | any staff token (each part follows the own rights of the person) | Center home in one call |
| POST | `/client-logs` | public | Browser error report |
| GET | `/health` | public | Gateway health |
| GET | `/ready` | public | Gateway readiness |
| GET | `/.well-known/jwks.json` | public | JWKS (public signing keys) |
| POST | `/tenants/register` | public | Register a center / solo tutor |
| GET | `/plans` | public | List plans |
| GET | `/plan` | tenant.profile.read + the owner role | My plan and usage (owner only) |
| GET | `/tenant` | tenant.profile.read | Get my center profile |
| GET | `/me/center` | login | My center (any signed-in account) |
| PATCH | `/tenant` | tenant.profile.update | Update my center profile |
| POST | `/files/uploads` | tenant.profile.update | Ask to upload a logo / banner |
| POST | `/files/{{fileId}}/complete` | tenant.profile.update | Finish an upload |
| GET | `/files/{{fileId}}` | tenant.profile.read | Get a file link |
| DELETE | `/files/{{fileId}}` | tenant.profile.update | Remove a logo / banner |
| GET | `/branches` | tenant.branch.read | List branches |
| POST | `/branches` | tenant.branch.create | Create branch |
| GET | `/branches/{{branchId}}` | tenant.branch.read | Get branch |
| PATCH | `/branches/{{branchId}}` | tenant.branch.update | Update branch |
| DELETE | `/branches/{{branchId}}` | tenant.branch.delete | Delete branch (soft) |
| GET | `/settings` | tenant.settings.read | List all settings |
| GET | `/settings/fees.defaults` | tenant.settings.read | Get one setting |
| PUT | `/settings/fees.defaults` | tenant.settings.update | Update a setting |
| GET | `/operating-days` | tenant.calendar.read | Get operating days |
| PUT | `/operating-days` | tenant.calendar.update | Set operating days |
| GET | `/holidays` | tenant.calendar.read | List holidays |
| POST | `/holidays` | tenant.calendar.create | Add holiday |
| DELETE | `/holidays/{{holidayId}}` | tenant.calendar.delete | Delete holiday |
| GET | `/academic-sessions` | academic.session.read | List academic sessions |
| POST | `/academic-sessions` | academic.session.create | Create academic session |
| PATCH | `/academic-sessions/{{academicSessionId}}` | academic.session.update | Update academic session |
| POST | `/academic-sessions/{{academicSessionId}}/set-current` | academic.session.update | Set current academic session |
| GET | `/education-levels` | academic.level.read | List education levels |
| POST | `/education-levels` | academic.level.create | Create education level |
| PATCH | `/education-levels/{{educationLevelId}}` | academic.level.update | Update education level |
| DELETE | `/education-levels/{{educationLevelId}}` | academic.level.delete | Delete education level |
| GET | `/groups` | academic.group.read | List groups |
| POST | `/groups` | academic.group.create | Create group |
| PATCH | `/groups/{{groupId}}` | academic.group.update | Update group |
| DELETE | `/groups/{{groupId}}` | academic.group.delete | Delete group |
| GET | `/subjects` | academic.subject.read | List subjects |
| POST | `/subjects` | academic.subject.create | Create subject |
| PATCH | `/subjects/{{subjectId}}` | academic.subject.update | Update subject |
| DELETE | `/subjects/{{subjectId}}` | academic.subject.delete | Delete subject |
| GET | `/courses` | academic.course.read | List courses |
| POST | `/courses` | academic.course.create | Create course |
| PATCH | `/courses/{{courseId}}` | academic.course.update | Update course |
| DELETE | `/courses/{{courseId}}` | academic.course.delete | Delete course |
| GET | `/classes` | academic.class.read | List classes |
| POST | `/classes` | academic.class.create | Create class |
| GET | `/classes/{{classId}}` | academic.class.read | Get class (with its subjects) |
| PATCH | `/classes/{{classId}}` | academic.class.update | Update class |
| DELETE | `/classes/{{classId}}` | academic.class.delete | Delete class |
| PUT | `/classes/{{classId}}/subjects` | academic.class.update | Set the subjects of a class |
| GET | `/branches/{{branchId}}/classrooms` | academic.classroom.read | List classrooms of a branch |
| POST | `/branches/{{branchId}}/classrooms` | academic.classroom.create | Add classroom |
| PATCH | `/classrooms/{{classroomId}}` | academic.classroom.update | Update classroom |
| DELETE | `/classrooms/{{classroomId}}` | academic.classroom.delete | Delete classroom |
| GET | `/batches` | academic.batch.read | List batches |
| POST | `/batches` | academic.batch.create | Create batch |
| GET | `/batches/{{batchId}}` | academic.batch.read | Get batch |
| PATCH | `/batches/{{batchId}}` | academic.batch.update | Update batch |
| DELETE | `/batches/{{batchId}}` | academic.batch.delete | Delete batch |
| POST | `/batches/{{batchId}}/duplicate` | academic.batch.create | Duplicate batch |
| POST | `/batches/{{batchId}}/status` | academic.batch.update | Change batch status |
| PUT | `/batches/{{batchId}}/subjects` | academic.batch.update | Set the subjects of a batch |
| GET | `/batches/{{batchId}}/capacity` | academic.batch.read | Batch capacity |
| GET | `/academic/templates` | academic.class.read | List starter templates |
| POST | `/academic/templates/apply` | academic.class.create | Import a starter template |
| GET | `/students` | students.student.read | List students |
| POST | `/students` | students.student.create | Add student |
| GET | `/students/{{studentId}}` | students.student.read | Get student |
| PATCH | `/students/{{studentId}}` | students.student.update | Update student |
| POST | `/students/{{studentId}}/status` | students.student.update | Change student status |
| POST | `/students/{{studentId}}/qr-token` | students.student.update | New QR token |
| DELETE | `/students/{{studentId}}` | students.student.delete | Delete student (soft) |
| POST | `/students/{{studentId}}/guardians` | students.guardian.update | Link a guardian |
| DELETE | `/students/{{studentId}}/guardians/{{guardianId}}` | students.guardian.update | Unlink a guardian |
| GET | `/guardians` | students.guardian.read | List guardians |
| POST | `/guardians` | students.guardian.create | Add guardian |
| GET | `/guardians/{{guardianId}}` | students.guardian.read | Get guardian |
| POST | `/guardians/{{guardianId}}/invite` | guardians.account.create | Invite a guardian to sign in |
| POST | `/students/{{studentId}}/invite` | students.student.update | Invite a student to sign in |
| GET | `/student/me` | login | My own record (student) |
| GET | `/guardian/children` | login | My children (guardian) |
| GET | `/guardian/children/{{studentId}}` | login | One of my children (guardian) |
| PATCH | `/guardians/{{guardianId}}` | students.guardian.update | Update guardian |
| DELETE | `/guardians/{{guardianId}}` | students.guardian.update | Delete guardian |
| GET | `/teachers` | teachers.teacher.read | List teachers |
| POST | `/teachers` | teachers.teacher.create | Add teacher |
| GET | `/teachers/{{teacherId}}` | teachers.teacher.read | Get teacher |
| PATCH | `/teachers/{{teacherId}}` | teachers.teacher.update | Update teacher |
| DELETE | `/teachers/{{teacherId}}` | teachers.teacher.delete | Delete teacher (soft) |
| GET | `/teachers/{{teacherId}}/workload` | teachers.teacher.read | Teacher workload |
| POST | `/students/{{studentId}}/photo` | students.student.update | Student photo — 1) ask for an upload |
| POST | `/students/{{studentId}}/photo/complete` | students.student.update | Student photo — 3) complete |
| DELETE | `/students/{{studentId}}/photo` | students.student.update | Remove student photo |
| POST | `/teachers/{{teacherId}}/photo` | teachers.teacher.update | Teacher photo — 1) ask for an upload |
| POST | `/teachers/{{teacherId}}/photo/complete` | teachers.teacher.update | Teacher photo — 3) complete |
| DELETE | `/teachers/{{teacherId}}/photo` | teachers.teacher.update | Remove teacher photo |
| GET | `/students/import/template` | students.student.create | Student import template |
| POST | `/students/import` | students.student.create | Import students (CSV) |
| GET | `/teachers/import/template` | teachers.teacher.create | Teacher import template |
| POST | `/teachers/import` | teachers.teacher.create | Import teachers (CSV) |
| GET | `/import-jobs` | login | Import jobs (recent) |
| GET | `/import-jobs/{{importJobId}}` | login | Import job status + row errors |
| GET | `/import-jobs/{{importJobId}}/errors.csv` | login | Import error report (CSV) |
| POST | `/students/bulk` | students.student.update (status) / students.enrollment.create (enroll) | Bulk action on students |
| GET | `/students/export` | students.student.export | Export students (CSV) |
| GET | `/teachers/export` | teachers.teacher.read | Export teachers (CSV) |
| POST | `/teachers/{{teacherId}}/invite` | teachers.teacher.update | Invite a teacher to sign in |
| GET | `/batches/{{batchId}}/teachers` | academic.batch.read | Batch teachers |
| PUT | `/batches/{{batchId}}/teachers` | academic.batch.update | Set the teachers of a batch |
| GET | `/batches/{{batchId}}/students` | students.student.read | Students of a batch |
| GET | `/enrollments` | students.enrollment.read | List enrollments |
| POST | `/enrollments` | students.enrollment.create | Request an enrollment |
| GET | `/enrollments/{{enrollmentId}}` | students.enrollment.read | Get enrollment |
| POST | `/enrollments/{{enrollmentId}}/approve` | students.enrollment.approve | Approve enrollment |
| POST | `/enrollments/{{enrollmentId}}/reject` | students.enrollment.approve | Reject enrollment |
| POST | `/enrollments/{{enrollmentId}}/cancel` | students.enrollment.update | Cancel a request |
| POST | `/enrollments/{{enrollmentId}}/withdraw` | students.enrollment.update | Withdraw a student |
| POST | `/enrollments/{{enrollmentId}}/transfer` | students.enrollment.approve | Transfer to another batch |
| POST | `/enrollments/{{enrollmentId}}/re-enroll` | students.enrollment.create | Enroll again |
| GET | `/batches/{{batchId}}/waiting-list` | students.enrollment.read | Waiting list of a batch |
| POST | `/batches/{{batchId}}/waiting-list` | students.enrollment.create | Add to waiting list |
| DELETE | `/waiting-list/{{waitingId}}` | students.enrollment.update | Remove from waiting list |
| POST | `/waiting-list/{{waitingId}}/promote` | students.enrollment.create | Promote from waiting list |
| GET | `/platform/analytics` | platform.tenant.read | Platform analytics |
| GET | `/platform/stats` | platform.tenant.read | Platform stats |
| GET | `/platform/tenants` | platform.tenant.read | List centers |
| GET | `/platform/tenants/{{tenantId}}` | platform.tenant.read | Center detail |
| POST | `/platform/tenants/{{tenantId}}/approve` | platform.tenant.approve | Approve center |
| POST | `/platform/tenants/{{tenantId}}/suspend` | platform.tenant.approve | Suspend center |
| POST | `/platform/tenants/{{tenantId}}/reactivate` | platform.tenant.approve | Reactivate center |
| GET | `/platform/payments?status=succeeded&limit=15` | platform.tenant.read | Payments (platform) |
| GET | `/platform/renewals?window=30` | platform.tenant.read | Renewals (platform) |
| GET | `/platform/usage?limit=10` | platform.tenant.read | Usage by center (platform) |
| GET | `/platform/settings` | platform.tenant.read | Platform settings |
| PUT | `/platform/settings` | platform.tenant.update | Change platform settings |
| GET | `/platform/plans` | platform.plan.read | Plans (platform) |
| POST | `/platform/plans` | platform.plan.create | Add a plan |
| PUT | `/platform/plans/gold` | platform.plan.update | Change a plan |
| DELETE | `/platform/plans/gold` | platform.plan.update | Delete a plan |
| PUT | `/platform/tenants/{{tenantId}}/plan` | platform.tenant.update | Assign plan |
| GET | `/auth/platform/users` | platform.user.read | List platform staff |
| POST | `/auth/platform/users` | platform.user.create | Invite platform staff |
| GET | `/batches/{{batchId}}/schedule-rules` | schedule.session.read | Weekly rules of a batch |
| POST | `/batches/{{batchId}}/schedule-rules` | schedule.session.create | Add a weekly class |
| PATCH | `/schedule-rules/{{ruleId}}` | schedule.session.update | Change a weekly class |
| DELETE | `/schedule-rules/{{ruleId}}` | schedule.session.delete | Stop a weekly class |
| POST | `/batches/{{batchId}}/schedule/generate` | schedule.session.create | Generate classes from the weekly rules |
| POST | `/schedule/check-conflicts` | schedule.session.read | Check for conflicts before saving |
| GET | `/calendar` | schedule.session.read | Calendar (day / week / month) |
| GET | `/me/schedule` | schedule.session.read | My schedule |
| GET | `/sessions` | schedule.session.read | List classes |
| POST | `/sessions` | schedule.session.create | Add a one-time class |
| GET | `/sessions/{{sessionId}}` | schedule.session.read | Get a class |
| PATCH | `/sessions/{{sessionId}}` | schedule.session.update | Edit a class |
| POST | `/sessions/{{sessionId}}/cancel` | schedule.session.update | Cancel a class |
| POST | `/sessions/{{sessionId}}/reschedule` | schedule.session.update | Reschedule a class |
| GET | `/sessions/{{sessionId}}/substitute-suggestions` | schedule.session.update | Substitute suggestions |
| POST | `/sessions/{{sessionId}}/substitute` | schedule.session.update | Set or remove a substitute |
| POST | `/sessions/{{sessionId}}/complete` | schedule.session.read (+ own class, or schedule.session.update) | Complete a class |
| GET | `/sessions/{{sessionId}}/attendance` | attendance.record.read | Roster of a class |
| PUT | `/sessions/{{sessionId}}/attendance` | attendance.record.create | Mark attendance (bulk) |
| GET | `/students/{{studentId}}/id-card` | students.student.read | Student ID card (QR) |
| POST | `/attendance/scan` | attendance.record.create | Scan a QR card |
| GET | `/attendance/corrections` | attendance.record.read | List correction requests |
| POST | `/attendance/corrections` | attendance.record.create | Ask for a correction |
| POST | `/attendance/corrections/{{correctionId}}/approve` | attendance.record.update | Approve a correction |
| POST | `/attendance/corrections/{{correctionId}}/reject` | attendance.record.update | Reject a correction |
| GET | `/me/attendance` | attendance.record.read | My attendance (student / guardian) |
| GET | `/reports/attendance/batch` | attendance.record.read (+ attendance.record.export for CSV) | Report: one batch |
| GET | `/reports/attendance/low` | attendance.record.read (+ attendance.record.export for CSV) | Report: low attendance |
| GET | `/reports/attendance/student/{{studentId}}` | attendance.record.read (+ attendance.record.export for CSV) | Report: one student |
| POST | `/teacher-attendance/check-in` | attendance.record.create | Teacher check-in |
| POST | `/teacher-attendance/check-out` | attendance.record.create | Teacher check-out |
| GET | `/teacher-attendance` | teachers.teacher.read | Teachers of a day |
| PUT | `/teachers/{{teacherId}}/attendance` | teachers.teacher.update | Set a teacher's day |
| GET | `/teachers/{{teacherId}}/attendance/monthly` | teachers.teacher.read | Teacher month |
| GET | `/teacher-leaves` | attendance.record.read | List leave requests |
| GET | `/teacher-attendance/today` | attendance.record.read | My check-in today |
| POST | `/teacher-leaves` | attendance.record.create | Ask for leave |
| POST | `/teacher-leaves/{{leaveId}}/approve` | attendance.record.update | Approve leave |
| POST | `/teacher-leaves/{{leaveId}}/reject` | attendance.record.update | Reject leave |
| GET | `/notify/notifications` | login | My notifications |
| GET | `/notify/notifications/unread-count` | login | Unread count |
| POST | `/notify/notifications/{{notificationId}}/read` | login | Mark one as read |
| POST | `/notify/notifications/read-all` | login | Mark all as read |
| GET | `/audit-log` | users.audit.read (owner only by default) | List audit lines |
| GET | `/audit-log/export` | users.audit.read | Export audit lines (CSV) |
| POST | `/batches/{{batchId}}/announcements` | academic.batch.update | Announce to a batch |
| GET | `/batches/{{batchId}}/announcements` | academic.batch.read | Announcements of a batch |
| GET | `/notify/delivery-log` | users.audit.read (owner only by default) | Delivery log |
| GET | `/notify/templates` | tenant.settings.read | List templates |
| PUT | `/notify/templates/{{templateKey}}/{{locale}}` | tenant.settings.update | Save wording |
| DELETE | `/notify/templates/{{templateKey}}/{{locale}}` | tenant.settings.update | Back to the standard wording |
| POST | `/notify/templates/{{templateKey}}/{{locale}}/preview` | tenant.settings.read | Preview wording |
| GET | `/billing/fee-plans` | fees.rule.read | List fee plans |
| POST | `/billing/fee-plans` | fees.rule.create | Create fee plan |
| GET | `/billing/fee-plans/{{feePlanId}}` | fees.rule.read | Get fee plan |
| PATCH | `/billing/fee-plans/{{feePlanId}}` | fees.rule.update | Update fee plan |
| PUT | `/billing/fee-plans/{{feePlanId}}/rules` | fees.rule.update | Set special prices |
| POST | `/billing/fee-plans/{{feePlanId}}/preview` | fees.rule.read | Preview a price |
| DELETE | `/billing/fee-plans/{{feePlanId}}` | fees.rule.delete | Delete fee plan |
| POST | `/billing/fee-assignments` | fees.invoice.create (staff only) | Put a fee plan on students |
| GET | `/billing/fee-assignments` | fees.invoice.read (staff only) | List fee assignments |
| DELETE | `/billing/fee-assignments/{{assignmentId}}` | fees.invoice.update (staff only) | Stop a fee assignment |
| POST | `/billing/invoices/generate` | fees.invoice.create (staff only) | Create invoices of a month |
| POST | `/billing/invoices/one-off` | fees.invoice.create (staff only) | Create a one-off invoice |
| GET | `/billing/reports/overview` | fees.invoice.read (staff only) | Money dashboard |
| GET | `/billing/reports/collections` | fees.payment.read (staff only) | Payments received (report) |
| GET | `/billing/reports/revenue?from=2026-12-01&to=2026-12-31&by=batch` | fees.invoice.read (branch-scoped) | Revenue by batch or subject (report) |
| GET | `/billing/reports/cash?from=2026-12-01&to=2026-12-31` | fees.payment.read (branch-scoped) | Cash summary (report) |
| POST | `/billing/reports/exported` | fees.payment.read | Note that a report was downloaded |
| GET | `/billing/reports/dues` | fees.invoice.read (staff only) | Who owes (report) |
| GET | `/billing/reports/dues/export` | fees.invoice.read (staff only) | Who owes (CSV download) |
| GET | `/billing/reports/collections/export?from=2026-12-01&to=2026-12-31` | fees.payment.read (staff only) | Payments received (CSV download) |
| GET | `/billing/invoices/{{invoiceId}}` | fees.invoice.read (staff only) | One invoice (for printing) |
| GET | `/billing/invoices` | fees.invoice.read (staff only) | List invoices |
| POST | `/billing/invoices/{{invoiceId}}/waiver-requests` | fees.invoice.update (staff only) | Ask to forgive an amount |
| GET | `/billing/waiver-requests` | fees.invoice.read (staff only) | List forgive requests |
| POST | `/billing/waiver-requests/{{waiverRequestId}}/approve` | fees.payment.approve (staff only; not your own request) | Approve a forgive request |
| POST | `/billing/waiver-requests/{{waiverRequestId}}/reject` | fees.payment.approve (staff only) | Refuse a forgive request |
| POST | `/billing/invoices/{{invoiceId}}/void` | fees.invoice.delete (staff only) | Cancel an invoice |
| POST | `/billing/payments` | fees.payment.create (staff only) | Record a payment |
| POST | `/billing/payments/group` | fees.payment.create (staff only; accepted at once with fees.payment.approve) | One payment for several invoices |
| GET | `/billing/payments/groups/{{groupId}}/receipt` | fees.payment.read (staff only) | Combined receipt |
| POST | `/billing/payments/groups/{{groupId}}/verify` | fees.payment.approve (staff only) | Accept a combined payment |
| POST | `/billing/payments/groups/{{groupId}}/reject` | fees.payment.approve (staff only) | Refuse a combined payment |
| POST | `/billing/payments/groups/{{groupId}}/reverse` | fees.payment.approve (staff only) | Take a combined payment back |
| GET | `/billing/payments` | fees.payment.read (staff only) | List payments |
| POST | `/billing/payments/{{paymentId}}/verify` | fees.payment.approve (staff only) | Approve a payment |
| POST | `/billing/payments/{{paymentId}}/reject` | fees.payment.approve (staff only) | Reject a payment |
| GET | `/billing/payments/{{paymentId}}/receipt` | fees.payment.read (staff only) | Receipt |
| GET | `/billing/payment-accounts` | fees.payment.read (staff only) | Where to pay (read) |
| PUT | `/billing/payment-accounts` | fees.rule.update (staff only) | Where to pay (save) |
| GET | `/billing/me/fees` | student or guardian account | My fees (student / guardian) |
| POST | `/billing/me/payments` | student or guardian account | Report a payment (student / guardian) |
| GET | `/billing/me/invoices/{{invoiceId}}` | student / guardian account (own children only) | My invoice (student / guardian, for printing) |
| GET | `/billing/me/payments/{{paymentId}}/receipt` | student or guardian account | My receipt (student / guardian) |
| POST | `/billing/payments/{{paymentId}}/reverse` | fees.payment.approve (staff only) | Take back an accepted payment |
| POST | `/billing/invoices/{{invoiceId}}/waive` | fees.payment.approve (staff only) | Forgive an amount (waiver) |
| GET | `/billing/discounts` | fees.rule.read (staff only) | List discounts |
| GET | `/billing/students/{{studentId}}/fee-preview` | fees.rule.read (branch-scoped) | Price check for a student (staff) |
| GET | `/billing/me/fee-preview?student_id={{studentId}}` | student or guardian account (own children only) | Price check (student / guardian) |
| POST | `/billing/promo/redeem` | fees.rule.update (staff only; strict rate limit) | Enter a promo code for a student (staff) |
| POST | `/billing/me/promo` | student or guardian account (own children only; strict rate limit) | Enter a promo code (student / guardian) |
| POST | `/billing/discounts` | fees.rule.create (staff only) | Create a discount |
| DELETE | `/billing/discounts/{{discountId}}` | fees.rule.delete (staff only) | Stop a discount |
| POST | `/billing/discounts/{{discountId}}/students` | fees.rule.update (staff only) | Give a discount to a student |
| DELETE | `/billing/discounts/{{discountId}}/students/{{studentId}}` | fees.rule.update (staff only) | Take a discount away from a student |
| GET | `/billing/batch-fees` | fees.invoice.read (staff only) | Fees that follow a batch |
| DELETE | `/billing/batch-fees/{{batchId}}/{{feePlanId}}` | fees.invoice.update (staff only) | Stop a fee following a batch |
| GET | `/billing/settings` | fees.invoice.read (staff only) | Billing settings (read) |
| PUT | `/billing/settings` | fees.rule.update (staff only) | Billing settings (save) |
| POST | `/billing/jobs/run` | fees.invoice.update (staff of the whole center) | Run the hourly billing work now |
| GET | `/billing/gateway` | fees.rule.update (staff of the whole center) | Online payment account (read) |
| PUT | `/billing/gateway` | fees.rule.update (staff of the whole center) | Online payment account (save and test) |
| DELETE | `/billing/gateway` | fees.rule.update (staff of the whole center) | Remove online payment account |
| POST | `/billing/online-payments/initiate` | student or guardian account | Start an online payment |
| POST | `/tenants/{{tenantId}}/signup-payment` | public | Pay again for a sign-up (public) |
| POST | `/billing/online-payments/callback/{{tenantId}}/success` | public | SSLCommerz sends the browser back / notifies (public) |
| GET | `/plan/payments` | tenant.profile.read | Plan payments (what is possible, history) |
| POST | `/plan/payments/initiate` | tenant.profile.update (center staff) | Start paying for a plan |
| POST | `/plan/payments/callback/{{tenantId}}/success` | public | SSLCommerz sends the browser back / notifies (public) |

## 1. Sign in & session

### Login

`POST /auth/login` · 🌐 public

Phone (any BD format) or email. **Plan ended:** when the center was suspended because its plan ended, the center OWNER can still sign in — the answer carries `lapsed: true` and the token is renewal-only (JWT claim `lapsed`, permissions cut to the profile; the gateway lets it call only `/auth/*`, `GET /plan`, `GET /plan/payments`, `POST /plan/payments/initiate`, `GET /plans`; everything else is `403 PLAN_ENDED`). Everyone else gets `403 TENANT_PLAN_ENDED`; a manual suspension still gives `403 TENANT_SUSPENDED` for all. Renewing clears the flag at the next refresh. Sets the `sc_refresh` cookie (browser apps add `?app=admin` or `?app=portal` and get `sc_refresh_<app>` instead, so two apps on one host do not sign each other out; same on refresh, logout and switch). If the same phone exists in several centers → `409 TENANT_REQUIRED`: resend with `tenant_slug` (e.g. `demo-center`). Add `"return_refresh_token": true` to also get the refresh token in the body (non-browser clients). **One person in several centers** (a guardian or student whose logins share one account, see `/auth/invite/accept`): when no center is named the answer is `200 { choose_center: true, centers: [{ tenant_id, slug, name, logo_url, user_type, children_count? }] }` — no token, no cookie, and only after the password was right; sign in again with the chosen `tenant_id` (or `tenant_slug`). A person with a single open center is signed in directly.

```bash
curl -X POST "$BASE/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"identifier":"01700000001","password":"Demo12345"}'
```

**Body**
```json
{
  "identifier": "01700000001",
  "password": "Demo12345"
}
```

**Response 200**
```json
{
  "access_token": "<jwt, valid 15 min>",
  "expires_in": 900,
  "user": {
    "id": "uuid",
    "tenant_id": "uuid | null",
    "user_type": "platform | staff | teacher | student | guardian",
    "display_name": "Demo Owner",
    "locale": "bn",
    "must_change_password": false
  }
}
```

**Errors:** 401 INVALID_CREDENTIALS · 423 ACCOUNT_LOCKED · 403 TENANT_SUSPENDED / TENANT_PLAN_ENDED / ACCOUNT_INACTIVE · 409 TENANT_REQUIRED

### Refresh token

`POST /auth/refresh` · 🌐 public

Uses the `sc_refresh` cookie (Postman keeps it automatically) or `{ "refresh_token": "..." }`. Rotates the token; replaying an old one revokes the session (`REFRESH_REUSE_DETECTED`) — except within `REFRESH_REUSE_LEEWAY_SECONDS` (default 10) of the rotation, where two tabs racing just get `INVALID_REFRESH_TOKEN` and the session stays.

```bash
curl -X POST "$BASE/api/v1/auth/refresh" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "access_token": "<jwt, valid 15 min>",
  "expires_in": 900,
  "user": {
    "id": "uuid",
    "tenant_id": "uuid | null",
    "user_type": "platform | staff | teacher | student | guardian",
    "display_name": "Demo Owner",
    "locale": "bn",
    "must_change_password": false
  }
}
```

**Errors:** 401 INVALID_REFRESH_TOKEN / REFRESH_REUSE_DETECTED

### Logout (this device)

`POST /auth/logout` · 🔒 token

Revokes the current session immediately.

```bash
curl -X POST "$BASE/api/v1/auth/logout" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### Logout everywhere

`POST /auth/logout-all` · 🔒 token

Revokes all of the user’s sessions.

```bash
curl -X POST "$BASE/api/v1/auth/logout-all" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### My centers

`GET /auth/me/centers` · 🔒 token

Every center this login belongs to (one entry for most people), with the center name and logo (from Core; `logo_url` is a short-lived link) and `current: true` for the one this token is for. For a guardian `children_count` is the number of linked children there. Centers that are suspended or pending are not listed.

```bash
curl -X GET "$BASE/api/v1/auth/me/centers" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "tenant_id": "uuid",
      "slug": "bright-future",
      "name": "Bright Future Coaching",
      "logo_url": "https://…",
      "user_type": "guardian",
      "children_count": 2,
      "current": true
    }
  ]
}
```

### Switch center

`POST /auth/switch` · 🔒 token

Enter another center of the SAME person without the password: opens a session there (cookie + tokens like login) and ends the current session. `404 CENTER_NOT_AVAILABLE` if the person has no active login in that center (or a suspended center).

```bash
curl -X POST "$BASE/api/v1/auth/switch" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"tenant_id":"{{tenantId}}"}'
```

**Body**
```json
{
  "tenant_id": "{{tenantId}}"
}
```

**Response 200**
```json
{
  "access_token": "<jwt, valid 15 min>",
  "expires_in": 900,
  "user": {
    "id": "uuid",
    "tenant_id": "uuid | null",
    "user_type": "platform | staff | teacher | student | guardian",
    "display_name": "Demo Owner",
    "locale": "bn",
    "must_change_password": false
  }
}
```

**Errors:** 404 CENTER_NOT_AVAILABLE · 401 SESSION_REVOKED

### Me (profile + permissions)

`GET /auth/me` · 🔒 token

Always fresh from the database. Fails with `SESSION_REVOKED` after logout.

```bash
curl -X GET "$BASE/api/v1/auth/me" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "locale": "bn",
  "must_change_password": false,
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "roles": [
    "owner"
  ],
  "perms": [
    "users.*",
    "fees.*",
    "..."
  ],
  "branch_ids": [],
  "linked_student_ids": []
}
```

## 2. Password & invites

### Forgot password (send code)

`POST /auth/password/forgot` · 🌐 public

Always `202`, whether or not the account exists. Code is 6 digits, valid 10 min, max 5 per hour. In dev read it with `docker logs sc-notify-app-1`.

```bash
curl -X POST "$BASE/api/v1/auth/password/forgot" \
  -H "Content-Type: application/json" \
  -d '{"identifier":"01700000003"}'
```

**Body**
```json
{
  "identifier": "01700000003"
}
```

**Response 202**
```json
{
  "status": "accepted"
}
```

### Reset password with code

`POST /auth/password/reset` · 🌐 public

Password: 8+ chars with letters and digits. 5 wrong codes burn the code. Signs the user out everywhere.

```bash
curl -X POST "$BASE/api/v1/auth/password/reset" \
  -H "Content-Type: application/json" \
  -d '{"identifier":"01700000003","otp":"123456","new_password":"NewPassw0rd1"}'
```

**Body**
```json
{
  "identifier": "01700000003",
  "otp": "123456",
  "new_password": "NewPassw0rd1"
}
```

**Response 204** (empty body)

**Errors:** 400 INVALID_OTP · 422 WEAK_PASSWORD

### Accept invite

`POST /auth/invite/accept` · 🌐 public

Invited staff/teacher/guardian/student sets their first password using the invite code (valid 48 h). **Joining an existing login:** if a guardian/student is invited with an email that already has a login in another center, they must type that SAME password (the code only proves the email); the new center then joins the same login (one password, one sign-in, several centers). A different password → `409 ACCOUNT_EXISTS` and the code stays valid. Changing or resetting the password later changes it for all centers of the person.

```bash
curl -X POST "$BASE/api/v1/auth/invite/accept" \
  -H "Content-Type: application/json" \
  -d '{"identifier":"01711111111","otp":"123456","password":"Hired12345"}'
```

**Body**
```json
{
  "identifier": "01711111111",
  "otp": "123456",
  "password": "Hired12345"
}
```

**Response 204** (empty body)

**Errors:** 400 INVALID_OTP · 409 ACCOUNT_EXISTS · 422 WEAK_PASSWORD

### Change my password

`POST /auth/password/change` · 🔒 token

Keeps this session, signs out all other devices.

```bash
curl -X POST "$BASE/api/v1/auth/password/change" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"current_password":"Demo12345","new_password":"NewPassw0rd1"}'
```

**Body**
```json
{
  "current_password": "Demo12345",
  "new_password": "NewPassw0rd1"
}
```

**Response 204** (empty body)

**Errors:** 401 INVALID_CREDENTIALS · 422 WEAK_PASSWORD

## 3. Roles & permissions

### Permission catalog

`GET /auth/permissions` · 🔒 token · permission `users.role.read`

Grouped by module (platform permissions are hidden).

```bash
curl -X GET "$BASE/api/v1/auth/permissions" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "module": "fees",
      "permissions": [
        {
          "key": "fees.invoice.create",
          "resource": "invoice",
          "action": "create"
        }
      ]
    }
  ]
}
```

### List roles

`GET /auth/roles` · 🔒 token · permission `users.role.read`

System roles (read-only) + this center’s custom roles.

```bash
curl -X GET "$BASE/api/v1/auth/roles" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "key": "teacher",
      "name": "Teacher",
      "description": null,
      "is_system": true,
      "tenant_id": null,
      "permission_keys": [
        "attendance.record.create",
        "..."
      ],
      "user_count": 1
    }
  ]
}
```

### Create custom role

`POST /auth/roles` · 🔒 token · permission `users.role.create`

You can only include permissions you hold. Wildcards allowed (`fees.*`); `*` and `platform.*` are not.

```bash
curl -X POST "$BASE/api/v1/auth/roles" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Fee Viewer","description":"Read-only fees","permission_keys":["fees.invoice.read","fees.payment.read"]}'
```

**Body**
```json
{
  "name": "Fee Viewer",
  "description": "Read-only fees",
  "permission_keys": [
    "fees.invoice.read",
    "fees.payment.read"
  ]
}
```

**Response 201**
```json
{
  "id": "uuid",
  "key": "custom_fee_viewer",
  "name": "Fee Viewer",
  "description": "Read-only fees",
  "is_system": false,
  "permission_keys": [
    "fees.invoice.read",
    "fees.payment.read"
  ]
}
```

**Errors:** 409 ROLE_EXISTS · 422 INVALID_PERMISSION · 403 PRIVILEGE_ESCALATION

### Update custom role

`PATCH /auth/roles/{{customRoleId}}` · 🔒 token · permission `users.role.update`

Any field optional. Changes reach signed-in users at their next token refresh (≤ 15 min).

```bash
curl -X PATCH "$BASE/api/v1/auth/roles/$customRoleId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Fee Viewer 2","permission_keys":["fees.invoice.read"]}'
```

**Body**
```json
{
  "name": "Fee Viewer 2",
  "permission_keys": [
    "fees.invoice.read"
  ]
}
```

**Response 200**
```json
{
  "status": "updated",
  "note": "Permission changes reach signed-in users at their next token refresh (within 15 minutes)."
}
```

**Errors:** 403 ROLE_READ_ONLY (system role)

### Delete custom role

`DELETE /auth/roles/{{customRoleId}}` · 🔒 token · permission `users.role.delete`

Not allowed while assigned to users.

```bash
curl -X DELETE "$BASE/api/v1/auth/roles/$customRoleId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 409 ROLE_IN_USE · 403 ROLE_READ_ONLY

## 4. Users (center staff admin)

### List users

`GET /auth/users?type=teacher&page=1&limit=20` · 🔒 token · permission `users.user.read`

Filters: `type` (staff|teacher|student|guardian), `status`, `role` (role key), `q` (name/phone/email), `ids` (comma-separated user ids, up to 100 — to look up a few names, e.g. for the audit trail), `page`, `limit`.

```bash
curl -X GET "$BASE/api/v1/auth/users?type=teacher&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "tenant_id": "uuid",
      "user_type": "staff",
      "display_name": "Demo Owner",
      "phone": "+8801700000001",
      "email": "owner@demo.local",
      "status": "active",
      "locale": "bn",
      "last_login_at": "2026-11-06T06:00:00Z",
      "created_at": "2026-11-05T10:00:00Z",
      "profile_ref_id": null,
      "roles": [
        "owner"
      ]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Create (invite) staff or teacher

`POST /auth/users` · 🔒 token · permission `users.user.create`

Creates the login as `invited` and sends an invite code. Phone or email required.

```bash
curl -X POST "$BASE/api/v1/auth/users" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"user_type":"staff","display_name":"New Hire","phone":"01711111111","roles":[{"role_id":"{{roleId}}","scope_type":"tenant","branch_id":"uuid (only when scope_type = \"branch\")"}]}'
```

**Body**
```json
{
  "user_type": "staff",
  "display_name": "New Hire",
  "phone": "01711111111",
  "roles": [
    {
      "role_id": "{{roleId}}",
      "scope_type": "tenant",
      "branch_id": "uuid (only when scope_type = \"branch\")"
    }
  ]
}
```

**Response 201**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "invited",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "receptionist"
  ]
}
```

**Errors:** 409 USER_EXISTS · 403 PRIVILEGE_ESCALATION · 422 VALIDATION_ERROR

### Get user

`GET /auth/users/{{userId}}` · 🔒 token · permission `users.user.read`

Other centers’ users return 404.

```bash
curl -X GET "$BASE/api/v1/auth/users/$userId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "active",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "owner"
  ]
}
```

### Update user

`PATCH /auth/users/{{userId}}` · 🔒 token · permission `users.user.update`

All fields optional.

```bash
curl -X PATCH "$BASE/api/v1/auth/users/$userId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"display_name":"New Name","phone":"01722222222","email":"x@y.com","locale":"en"}'
```

**Body**
```json
{
  "display_name": "New Name",
  "phone": "01722222222",
  "email": "x@y.com",
  "locale": "en"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "active",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "owner"
  ]
}
```

### Suspend user

`POST /auth/users/{{userId}}/suspend` · 🔒 token · permission `users.user.update`

Signs the user out everywhere and blocks login.

```bash
curl -X POST "$BASE/api/v1/auth/users/$userId/suspend" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "suspended",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "owner"
  ]
}
```

**Errors:** 422 CANNOT_SUSPEND_SELF / LAST_OWNER

### Activate user

`POST /auth/users/{{userId}}/activate` · 🔒 token · permission `users.user.update`

```bash
curl -X POST "$BASE/api/v1/auth/users/$userId/activate" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "active",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "owner"
  ]
}
```

### Admin-trigger password reset

`POST /auth/users/{{userId}}/reset-password` · 🔒 token · permission `users.user.update`

Sends the user a fresh code and signs them out.

```bash
curl -X POST "$BASE/api/v1/auth/users/$userId/reset-password" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 202**
```json
{
  "status": "accepted"
}
```

### Replace user roles

`PUT /auth/users/{{userId}}/roles` · 🔒 token · permission `users.role.assign`

Replaces all assignments. `scope_type: "branch"` needs `branch_id`. Cannot assign a role stronger than your own.

```bash
curl -X PUT "$BASE/api/v1/auth/users/$userId/roles" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"roles":[{"role_id":"{{roleId}}","scope_type":"tenant","branch_id":"uuid (only when scope_type = \"branch\")"}]}'
```

**Body**
```json
{
  "roles": [
    {
      "role_id": "{{roleId}}",
      "scope_type": "tenant",
      "branch_id": "uuid (only when scope_type = \"branch\")"
    }
  ]
}
```

**Response 200**
```json
{
  "id": "uuid",
  "tenant_id": "uuid",
  "user_type": "staff",
  "display_name": "Demo Owner",
  "phone": "+8801700000001",
  "email": "owner@demo.local",
  "status": "active",
  "locale": "bn",
  "last_login_at": "2026-11-06T06:00:00Z",
  "created_at": "2026-11-05T10:00:00Z",
  "profile_ref_id": null,
  "roles": [
    "owner"
  ]
}
```

**Errors:** 403 PRIVILEGE_ESCALATION · 422 LAST_OWNER

## 5. My devices & login history

### My sessions

`GET /auth/me/sessions` · 🔒 token

Only the latest 3 devices are listed; `current: true` marks this device (always included).

```bash
curl -X GET "$BASE/api/v1/auth/me/sessions" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "device_name": "Chrome on Linux",
      "ip": "::ffff:172.24.0.1",
      "created_at": "2026-11-06T06:00:00Z",
      "last_used_at": "2026-11-06T06:05:00Z",
      "expires_at": "2026-12-06T06:00:00Z",
      "current": true
    }
  ]
}
```

### Sign out one of my devices

`DELETE /auth/me/sessions/{{sessionId}}` · 🔒 token

```bash
curl -X DELETE "$BASE/api/v1/auth/me/sessions/$sessionId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### My login history

`GET /auth/me/login-history` · 🔒 token

Last 50 attempts.

```bash
curl -X GET "$BASE/api/v1/auth/me/login-history" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "success": true,
      "failure_reason": null,
      "ip": "::ffff:172.24.0.1",
      "user_agent": "Mozilla/5.0",
      "created_at": "2026-11-06T06:00:00Z"
    }
  ]
}
```

### Center login history (admin)

`GET /auth/login-history?success=false&page=1&limit=20` · 🔒 token · permission `users.audit.read`

Filters: `user_id`, `success=true|false`, `page`, `limit`. For long histories add `paging=cursor` (+ `cursor` from the previous `meta.next_cursor`): newest first, no total, any depth; a bad cursor gives `422 BAD_CURSOR`.

```bash
curl -X GET "$BASE/api/v1/auth/login-history?success=false&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "user_id": "uuid | null",
      "identifier": "01700000003",
      "success": false,
      "failure_reason": "bad_password",
      "ip": "::1",
      "user_agent": "curl",
      "created_at": "2026-11-06T06:00:00Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Center active sessions (admin)

`GET /auth/sessions` · 🔒 token · permission `users.audit.read`

Only each person’s latest 3 sessions.

```bash
curl -X GET "$BASE/api/v1/auth/sessions" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "device_name": "Chrome on Linux",
      "ip": "::ffff:172.24.0.1",
      "created_at": "2026-11-06T06:00:00Z",
      "last_used_at": "2026-11-06T06:05:00Z",
      "expires_at": "2026-12-06T06:00:00Z",
      "display_name": "Demo Teacher"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Revoke a center session (admin)

`DELETE /auth/sessions/{{sessionId}}` · 🔒 token · permission `users.audit.read + users.user.update`

```bash
curl -X DELETE "$BASE/api/v1/auth/sessions/$sessionId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND (also other centers)

## 6. Platform & health

### Center home in one call

`GET /dashboard` · 🔒 token · permission `any staff token (each part follows the own rights of the person)`

Active students, teachers, open batches, admissions waiting, the classes of today and the money of this month, fetched in parallel with a short time limit each (default 4 s). A part that is slow or down is null and named in `partial`; a part the person may not read is null without being called a failure. The call is never an error because one service is down.

```bash
curl -X GET "$BASE/api/v1/dashboard" \
  -H "Authorization: Bearer $TOKEN"
```

**Response undefined**
```json
{
  "students": 30,
  "teachers": 4,
  "batches": 0,
  "pending_enrollments": 0,
  "today": [],
  "money": {
    "invoiced_this_month": "0.00",
    "collected_this_month": "0.00",
    "overdue": "0.00"
  },
  "partial": [],
  "generated_at": "2026-12-10T08:00:00.000Z"
}
```

**Errors:** 401 UNAUTHENTICATED

### Browser error report

`POST /client-logs` · 🌐 public

Frontends forward JS errors here; they end up in the gateway log files. Rate-limited.

```bash
curl -X POST "$BASE/api/v1/client-logs" \
  -H "Content-Type: application/json" \
  -d '{"message":"TypeError: x is undefined","url":"/student","app":"web-app"}'
```

**Body**
```json
{
  "message": "TypeError: x is undefined",
  "url": "/student",
  "app": "web-app"
}
```

**Response 204** (empty body)

### Gateway health

`GET /health` · 🌐 public

Not under /api/v1. Same for `/ready` on every service (ports 4100–4104).

```bash
curl -X GET "$BASE/health"
```

**Response 200**
```json
{
  "status": "ok",
  "service": "gateway",
  "time": "2026-11-06T06:00:00Z"
}
```

### Gateway readiness

`GET /ready` · 🌐 public

```bash
curl -X GET "$BASE/ready"
```

**Response 200**
```json
{
  "status": "ready",
  "service": "gateway",
  "checks": {
    "auth": "up"
  }
}
```

### JWKS (public signing keys)

`GET /.well-known/jwks.json` · 🌐 public

Served by the Auth service directly (port 4101), used by the gateway/services to verify tokens.

```bash
curl -X GET "$AUTH_URL/.well-known/jwks.json"
```

**Response 200**
```json
{
  "keys": [
    {
      "kty": "RSA",
      "n": "...",
      "e": "AQAB",
      "kid": "...",
      "alg": "RS256",
      "use": "sig"
    }
  ]
}
```

## 7. Center registration & profile

### Register a center / solo tutor

`POST /tenants/register` · 🌐 public

Public sign-up (strict rate limit). Creates the center, its main branch, default settings, Friday-closed calendar, current academic session and the owner login. `slug` is optional (derived from `name`). Status is `active` in dev, `pending` (waits for platform approval) in production. `business_models`: class_based | subject_based | hybrid | online | multi_branch. **`starter_template`** (optional, `nctb`): also imports Class 1–12, groups and subjects (see `POST /academic/templates/apply`). **`plan_code`** (optional, default `trial`): `trial` (free, 14 days) | `basic` | `standard` | `premium` (30 days each) — see `GET /plans`. **A paid plan is paid on SSLCommerz** (the platform account, `PLATFORM_SSLCZ_*`): the center is created `pending` with `signup_payment_due`, the answer has `payment_required: true`, `next: await_payment` and `payment.redirect_url` (the SSLCommerz page to send the browser to). Nothing is approved before the money is confirmed; then the plan starts that day and the center is approved (automatically when `TENANT_AUTO_APPROVE=true`, otherwise by the team). If SSLCommerz cannot be reached `payment` is null and `POST /tenants/{id}/signup-payment` gets a new page. With the account not set up (dev) a paid plan still takes the old dummy payment. **The plan end date is saved at sign-up** (now + the plan period) and returned as `tenant.plan_expires_at`; the platform team sees it at once and can change it (`PUT …/plan`). At the exact end moment an ACTIVE center is suspended automatically (a pending center is never ended; approval keeps the saved date, or restarts the period if that date already passed while it waited). The owner email (if given) becomes the center email and receives approval / plan notices.

```bash
curl -X POST "$BASE/api/v1/tenants/register" \
  -H "Content-Type: application/json" \
  -d '{"tenant_type":"coaching_center","name":"Sunrise Academy","slug":"sunrise-academy","business_models":["class_based","multi_branch"],"mediums":["bangla"],"curricula":["nctb"],"plan_code":"trial","owner":{"display_name":"Karim Uddin","phone":"01711223344","email":"karim@example.com","password":"Owner12345"}}'
```

**Body**
```json
{
  "tenant_type": "coaching_center",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "business_models": [
    "class_based",
    "multi_branch"
  ],
  "mediums": [
    "bangla"
  ],
  "curricula": [
    "nctb"
  ],
  "plan_code": "trial",
  "owner": {
    "display_name": "Karim Uddin",
    "phone": "01711223344",
    "email": "karim@example.com",
    "password": "Owner12345"
  }
}
```

**Response 201**
```json
{
  "tenant": {
    "id": "uuid",
    "name": "Sunrise Academy",
    "slug": "sunrise-academy",
    "tenant_type": "coaching_center",
    "status": "active",
    "plan_code": "trial",
    "plan_expires_at": "2026-11-22T10:30:00Z"
  },
  "owner_user_id": "uuid",
  "next": "login | await_approval"
}
```

**Errors:** 409 SLUG_TAKEN / USER_EXISTS · 422 VALIDATION_ERROR / WEAK_PASSWORD · 400 unknown plan_code · 402 PAYMENT_FAILED (nothing is created) · 429 RATE_LIMITED

### List plans

`GET /plans` · 🌐 public

Public. The plans a new center can choose from (shown on the sign-up wizard), read from the plan table the platform team edits: price, period, Bangla/English names and descriptions, what each allows (`limits`, `null` = no limit: active students, teachers, open batches, branches, rows per import file) and what it includes (`features`: `portal_logins`, `waiting_list`, `bulk_actions`, `export_csv`, `priority_support`). Hidden (retired) plans are not listed. Prices are suggestions until subscription billing exists (payment comes later).

```bash
curl -X GET "$BASE/api/v1/plans"
```

**Response 200**
```json
{
  "data": [
    {
      "code": "basic",
      "name": "Basic",
      "name_bn": "বেসিক",
      "description": "For solo tutors and small centers",
      "description_bn": "একক শিক্ষক ও ছোট সেন্টারের জন্য",
      "price_bdt": 500,
      "period_days": 30,
      "limits": {
        "max_active_students": 100,
        "max_teachers": 5,
        "max_active_batches": 10,
        "max_branches": 1,
        "max_import_rows": 500
      },
      "features": [
        "portal_logins"
      ]
    },
    {
      "code": "premium",
      "name": "Premium",
      "name_bn": "প্রিমিয়াম",
      "description": "No limits, priority support",
      "price_bdt": 3000,
      "period_days": 30,
      "limits": {
        "max_active_students": null,
        "max_teachers": null,
        "max_active_batches": null,
        "max_branches": null,
        "max_import_rows": 10000
      },
      "features": [
        "portal_logins",
        "waiting_list",
        "bulk_actions",
        "export_csv",
        "priority_support"
      ]
    }
  ]
}
```

### My plan and usage (owner only)

`GET /plan` · 🔒 token · permission `tenant.profile.read + the owner role`

This center's plan with its limits, what is used so far and which abilities are included (the "Your plan" card). **Only the center owner may see it** — staff, even with every permission, get `403 FORBIDDEN`, and the center profile (`GET /tenant`) leaves the plan fields out for them. Going over a number answers `403 PLAN_LIMIT_REACHED` and using an ability the plan lacks `403 PLAN_FEATURE_UNAVAILABLE`: the owner's message names the plan, the number and the cheapest plan that has the ability; everyone else gets the neutral sentence "This center has reached a limit. Please contact the center owner." Changing the plan or its numbers takes effect at once. Also returns `status`, `lapsed` (suspended because the plan ended) and `grace: { days, suspends_at, in_grace }` — after the end date the center keeps working for `grace.days` (set by the platform team) and the owner sees a renew banner while `in_grace` is true.

```bash
curl -X GET "$BASE/api/v1/plan" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "plan_code": "basic",
  "code": "basic",
  "name": "Basic",
  "name_bn": "বেসিক",
  "price_bdt": 500,
  "period_days": 30,
  "plan_expires_at": "2026-12-09T10:30:00Z",
  "limits": {
    "max_active_students": 100,
    "max_teachers": 5,
    "max_active_batches": 10,
    "max_branches": 1,
    "max_import_rows": 500
  },
  "features": [
    "portal_logins"
  ],
  "usage": {
    "students": 42,
    "teachers": 3,
    "open_batches": 4,
    "branches": 1
  }
}
```

**Errors:** 403 FORBIDDEN (not the owner)

### Get my center profile

`GET /tenant` · 🔒 token · permission `tenant.profile.read`

```bash
curl -X GET "$BASE/api/v1/tenant" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "business_models": [
    "class_based"
  ],
  "status": "active",
  "plan_code": "trial",
  "plan_expires_at": "2026-11-20T10:30:00Z",
  "plan_period_days": 14,
  "suspended_reason": null,
  "phone": "+8801711223344",
  "email": null,
  "address": null,
  "timezone": "Asia/Dhaka",
  "default_locale": "bn",
  "mediums": [
    "bangla"
  ],
  "curricula": [
    "nctb"
  ],
  "owner_user_id": "uuid",
  "logo_file_id": "uuid | null",
  "banner_file_id": "uuid | null",
  "logo_url": "signed link (15 min) | null",
  "banner_url": "signed link (15 min) | null",
  "created_at": "2026-11-06T06:00:00Z"
}
```

### My center (any signed-in account)

`GET /me/center` · 🔒 token

Name, logo, banner, contact and address of the signed-in person's own center. Needs no permission — works for students, teachers and guardians too — and shows nothing private (no plan, status or owner).

```bash
curl -X GET "$BASE/api/v1/me/center" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "phone": "+8801711223344",
  "email": null,
  "address": {
    "district": "Dhaka"
  },
  "logo_url": "https://… | null",
  "banner_url": "https://… | null"
}
```

**Errors:** 403 TENANT_ONLY (platform accounts)

### Update my center profile

`PATCH /tenant` · 🔒 token · permission `tenant.profile.update`

All fields optional. mediums: bangla | english_version | english_medium. curricula: nctb | cambridge | edexcel.

```bash
curl -X PATCH "$BASE/api/v1/tenant" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Sunrise Academy","phone":"01711223344","email":"info@sunrise.edu","address":{"district":"Dhaka","line1":"Road 5"},"mediums":["bangla"],"curricula":["nctb"],"business_models":["class_based"],"default_locale":"bn"}'
```

**Body**
```json
{
  "name": "Sunrise Academy",
  "phone": "01711223344",
  "email": "info@sunrise.edu",
  "address": {
    "district": "Dhaka",
    "line1": "Road 5"
  },
  "mediums": [
    "bangla"
  ],
  "curricula": [
    "nctb"
  ],
  "business_models": [
    "class_based"
  ],
  "default_locale": "bn"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "...": "same as GET /tenant"
}
```

### Ask to upload a logo / banner

`POST /files/uploads` · 🔒 token · permission `tenant.profile.update`

Step 1 of 3. `purpose`: `logo` (max 2 MB) or `banner` (max 5 MB). `content_type`: image/png, image/jpeg or image/webp. Returns a signed upload the browser sends straight to storage (the file never passes through the API). Storage decides the shape: **Cloudinary (default)** → `method: POST`, `url`, `fields` (signed: `public_id`, `timestamp`, `api_key`, `signature`, `allowed_formats`) and `file_field: file` — send a multipart form with the fields first and the file last; **S3-compatible** → `method: PUT`, `url`, `headers`.

```bash
curl -X POST "$BASE/api/v1/files/uploads" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"purpose":"logo","content_type":"image/png","size_bytes":48213}'
```

**Body**
```json
{
  "purpose": "logo",
  "content_type": "image/png",
  "size_bytes": 48213
}
```

**Response 201**
```json
{
  "file_id": "uuid",
  "upload": {
    "method": "POST",
    "url": "https://api.cloudinary.com/v1_1/<cloud>/image/upload",
    "fields": {
      "public_id": "smart-coaching/<tenant>/logo/<file>",
      "timestamp": "1700000000",
      "allowed_formats": "jpg,png,webp",
      "api_key": "…",
      "signature": "…"
    },
    "file_field": "file",
    "expires_in": 600
  }
}
```

**Errors:** 422 FILE_TYPE / FILE_TOO_LARGE · 403 TENANT_ONLY · 503 STORAGE_UNAVAILABLE (file storage is down; the rest of the API keeps working)

### Finish an upload

`POST /files/{{fileId}}/complete` · 🔒 token · permission `tenant.profile.update`

Step 3 of 3 (after the upload to storage). Checks the stored file (size and type must match what was declared), makes it the center's logo/banner and removes the previous one. Safe to repeat.

```bash
curl -X POST "$BASE/api/v1/files/$fileId/complete" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "purpose": "logo",
  "content_type": "image/png",
  "size_bytes": 48213,
  "status": "ready",
  "url": "signed view link",
  "url_expires_in": 900
}
```

**Errors:** 409 UPLOAD_MISSING (nothing uploaded yet) · 422 UPLOAD_MISMATCH (file refused and removed) · 410 FILE_GONE · 503 STORAGE_UNAVAILABLE (retry) · 404

### Get a file link

`GET /files/{{fileId}}` · 🔒 token · permission `tenant.profile.read`

Fresh signed view link (valid 15 min) for a finished upload.

```bash
curl -X GET "$BASE/api/v1/files/$fileId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "purpose": "logo",
  "content_type": "image/png",
  "size_bytes": 48213,
  "status": "ready",
  "url": "signed view link",
  "url_expires_in": 900
}
```

**Errors:** 404

### Remove a logo / banner

`DELETE /files/{{fileId}}` · 🔒 token · permission `tenant.profile.update`

Deletes the file and clears it from the center profile.

```bash
curl -X DELETE "$BASE/api/v1/files/$fileId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404

## 8. Branches

### List branches

`GET /branches` · 🔒 token · permission `tenant.branch.read`

`?include_inactive=true` also shows deactivated branches. Deleted branches are never listed.

```bash
curl -X GET "$BASE/api/v1/branches" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "tenant_id": "uuid",
      "name": "Main Branch",
      "code": "MAIN",
      "phone": null,
      "address": null,
      "is_main": true,
      "is_active": true,
      "created_at": "2026-11-06T06:00:00Z"
    }
  ]
}
```

### Create branch

`POST /branches` · 🔒 token · permission `tenant.branch.create`

Needs the `multi_branch` feature flag (settings `features.flags`) once the main branch exists. `code` is 2–10 letters/digits/-/_ (stored uppercase).

```bash
curl -X POST "$BASE/api/v1/branches" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Dhanmondi","code":"DHN","phone":"01711000000","address":{"district":"Dhaka"}}'
```

**Body**
```json
{
  "name": "Dhanmondi",
  "code": "DHN",
  "phone": "01711000000",
  "address": {
    "district": "Dhaka"
  }
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Dhanmondi",
  "code": "DHN",
  "is_main": false,
  "is_active": true
}
```

**Errors:** 403 BRANCH_LIMIT · 409 BRANCH_CODE_EXISTS

### Get branch

`GET /branches/{{branchId}}` · 🔒 token · permission `tenant.branch.read`

```bash
curl -X GET "$BASE/api/v1/branches/$branchId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Dhanmondi",
  "code": "DHN",
  "is_main": false,
  "is_active": true
}
```

### Update branch

`PATCH /branches/{{branchId}}` · 🔒 token · permission `tenant.branch.update`

The main branch cannot be deactivated.

```bash
curl -X PATCH "$BASE/api/v1/branches/$branchId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Dhanmondi 27","phone":"01711000001","is_active":true}'
```

**Body**
```json
{
  "name": "Dhanmondi 27",
  "phone": "01711000001",
  "is_active": true
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Dhanmondi 27",
  "code": "DHN"
}
```

**Errors:** 422 MAIN_BRANCH

### Delete branch (soft)

`DELETE /branches/{{branchId}}` · 🔒 token · permission `tenant.branch.delete`

The code becomes free again. Main branch cannot be deleted.

```bash
curl -X DELETE "$BASE/api/v1/branches/$branchId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 422 MAIN_BRANCH

## 9. Settings, calendar & academic sessions

### List all settings

`GET /settings` · 🔒 token · permission `tenant.settings.read`

```bash
curl -X GET "$BASE/api/v1/settings" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "key": "fees.defaults",
      "value": {
        "currency": "BDT",
        "due_day": 10,
        "late_fee_percent": 0,
        "grace_days": 3
      },
      "version": 1,
      "updated_at": "2026-11-06T06:00:00Z"
    }
  ]
}
```

### Get one setting

`GET /settings/fees.defaults` · 🔒 token · permission `tenant.settings.read`

Keys: `enrollment.rules`, `fees.defaults`, `attendance.rules`, `notifications.preferences`, `features.flags`, `grading.scale`, `branding.theme`, `numbering.formats`. A key never saved returns its default (or `null`) with `version: 0`. `notifications.preferences` is `{ email, in_app, sms, class_changes, announcements, absence_alerts, fee_reminders }` (all booleans, default true): `email` / `in_app` choose the channels for every notice, `class_changes` / `announcements` / `absence_alerts` switch a kind off (nobody is told by any channel); with both channels off nothing is sent.

```bash
curl -X GET "$BASE/api/v1/settings/fees.defaults" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "key": "fees.defaults",
  "value": {
    "currency": "BDT",
    "due_day": 10
  },
  "version": 1,
  "updated_at": "2026-11-06T06:00:00Z"
}
```

**Errors:** 404 UNKNOWN_SETTING

### Update a setting

`PUT /settings/fees.defaults` · 🔒 token · permission `tenant.settings.update`

Value is validated against the key’s JSON schema (e.g. `due_day` 1–28; `enrollment.rules.approval_required` must be `true`). Bumps `version` and emits `settings.updated`. Send `version` to protect against overwriting someone else’s change.

```bash
curl -X PUT "$BASE/api/v1/settings/fees.defaults" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"value":{"currency":"BDT","due_day":7,"late_fee_percent":2},"version":1}'
```

**Body**
```json
{
  "value": {
    "currency": "BDT",
    "due_day": 7,
    "late_fee_percent": 2
  },
  "version": 1
}
```

**Response 200**
```json
{
  "key": "fees.defaults",
  "value": {
    "currency": "BDT",
    "due_day": 7,
    "late_fee_percent": 2
  },
  "version": 2,
  "updated_at": "2026-11-06T06:10:00Z"
}
```

**Errors:** 422 INVALID_SETTING (errors[] lists problems) · 409 VERSION_CONFLICT · 404 UNKNOWN_SETTING

### Get operating days

`GET /operating-days?branch_id={{branchId}}` · 🔒 token · permission `tenant.calendar.read`

`?branch_id=` returns that branch’s hours, or the center-wide default with `inherited: true`. Weekday 0 = Sunday.

```bash
curl -X GET "$BASE/api/v1/operating-days?branch_id={{branchId}}" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "branch_id": "uuid | null",
  "inherited": false,
  "data": [
    {
      "weekday": 0,
      "is_open": true,
      "open_time": "08:00",
      "close_time": "21:00"
    },
    {
      "weekday": 5,
      "is_open": false,
      "open_time": null,
      "close_time": null
    }
  ]
}
```

### Set operating days

`PUT /operating-days` · 🔒 token · permission `tenant.calendar.update`

Replaces the list for the center (omit `branch_id`) or one branch. Open days need `open_time` < `close_time` (HH:mm).

```bash
curl -X PUT "$BASE/api/v1/operating-days" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"branch_id":"{{branchId}}","days":[{"weekday":6,"is_open":true,"open_time":"09:00","close_time":"18:00"},{"weekday":5,"is_open":false}]}'
```

**Body**
```json
{
  "branch_id": "{{branchId}}",
  "days": [
    {
      "weekday": 6,
      "is_open": true,
      "open_time": "09:00",
      "close_time": "18:00"
    },
    {
      "weekday": 5,
      "is_open": false
    }
  ]
}
```

**Response 200**
```json
{
  "branch_id": "uuid",
  "inherited": false,
  "data": [
    {
      "weekday": 5,
      "is_open": false,
      "open_time": null,
      "close_time": null
    }
  ]
}
```

**Errors:** 422 VALIDATION_ERROR

### List holidays

`GET /holidays?from=2026-12-01&to=2026-12-31` · 🔒 token · permission `tenant.calendar.read`

Filters: `from`, `to` (YYYY-MM-DD), `branch_id` (also includes center-wide ones).

```bash
curl -X GET "$BASE/api/v1/holidays?from=2026-12-01&to=2026-12-31" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "branch_id": null,
      "holiday_date": "2026-12-16",
      "title": "Victory Day",
      "kind": "holiday"
    }
  ]
}
```

### Add holiday

`POST /holidays` · 🔒 token · permission `tenant.calendar.create`

`kind`: holiday | exam_break | closure. `branch_id` optional (center-wide when omitted).

```bash
curl -X POST "$BASE/api/v1/holidays" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"holiday_date":"2026-12-16","title":"Victory Day","kind":"holiday"}'
```

**Body**
```json
{
  "holiday_date": "2026-12-16",
  "title": "Victory Day",
  "kind": "holiday"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "branch_id": null,
  "holiday_date": "2026-12-16",
  "title": "Victory Day",
  "kind": "holiday"
}
```

### Delete holiday

`DELETE /holidays/{{holidayId}}` · 🔒 token · permission `tenant.calendar.delete`

```bash
curl -X DELETE "$BASE/api/v1/holidays/$holidayId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### List academic sessions

`GET /academic-sessions` · 🔒 token · permission `academic.session.read`

```bash
curl -X GET "$BASE/api/v1/academic-sessions" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "2026",
      "start_date": "2026-01-01",
      "end_date": "2026-12-31",
      "is_current": true
    }
  ]
}
```

### Create academic session

`POST /academic-sessions` · 🔒 token · permission `academic.session.create`

The first session becomes current automatically; `is_current: true` switches the current one.

```bash
curl -X POST "$BASE/api/v1/academic-sessions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"2027","start_date":"2027-01-01","end_date":"2027-12-31","is_current":false}'
```

**Body**
```json
{
  "name": "2027",
  "start_date": "2027-01-01",
  "end_date": "2027-12-31",
  "is_current": false
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "2027",
  "start_date": "2027-01-01",
  "end_date": "2027-12-31",
  "is_current": false
}
```

**Errors:** 422 VALIDATION_ERROR (end before start)

### Update academic session

`PATCH /academic-sessions/{{academicSessionId}}` · 🔒 token · permission `academic.session.update`

```bash
curl -X PATCH "$BASE/api/v1/academic-sessions/$academicSessionId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"2027 Main","end_date":"2027-12-30"}'
```

**Body**
```json
{
  "name": "2027 Main",
  "end_date": "2027-12-30"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "2027 Main",
  "start_date": "2027-01-01",
  "end_date": "2027-12-30",
  "is_current": false
}
```

### Set current academic session

`POST /academic-sessions/{{academicSessionId}}/set-current` · 🔒 token · permission `academic.session.update`

Exactly one session is current.

```bash
curl -X POST "$BASE/api/v1/academic-sessions/$academicSessionId/set-current" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "2027",
  "is_current": true
}
```

## 9b. Academic structure (levels, classes, subjects, batches)

### List education levels

`GET /education-levels?page=1&limit=50` · 🔒 token · permission `academic.level.read`

A level that still has classes cannot be deleted (409 LEVEL_IN_USE).

```bash
curl -X GET "$BASE/api/v1/education-levels?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Secondary",
      "sort_order": 3
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create education level

`POST /education-levels` · 🔒 token · permission `academic.level.create`

Names are unique per center, ignoring capital letters.

```bash
curl -X POST "$BASE/api/v1/education-levels" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Secondary","sort_order":3}'
```

**Body**
```json
{
  "name": "Secondary",
  "sort_order": 3
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Secondary",
  "sort_order": 3
}
```

**Errors:** 409 LEVEL_EXISTS

### Update education level

`PATCH /education-levels/{{educationLevelId}}` · 🔒 token · permission `academic.level.update`

```bash
curl -X PATCH "$BASE/api/v1/education-levels/$educationLevelId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Secondary (edited)"}'
```

**Body**
```json
{
  "name": "Secondary (edited)"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Secondary",
  "sort_order": 3
}
```

**Errors:** 404 NOT_FOUND · 409 LEVEL_EXISTS

### Delete education level

`DELETE /education-levels/{{educationLevelId}}` · 🔒 token · permission `academic.level.delete`

Soft delete; the name can be used again afterwards.

```bash
curl -X DELETE "$BASE/api/v1/education-levels/$educationLevelId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND · 409 LEVEL_IN_USE

### List groups

`GET /groups?page=1&limit=50` · 🔒 token · permission `academic.group.read`

Science / Commerce / Humanities. In use by a batch or a class subject → 409 GROUP_IN_USE.

```bash
curl -X GET "$BASE/api/v1/groups?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Science"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create group

`POST /groups` · 🔒 token · permission `academic.group.create`

Names are unique per center, ignoring capital letters.

```bash
curl -X POST "$BASE/api/v1/groups" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Science"}'
```

**Body**
```json
{
  "name": "Science"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Science"
}
```

**Errors:** 409 GROUP_EXISTS

### Update group

`PATCH /groups/{{groupId}}` · 🔒 token · permission `academic.group.update`

```bash
curl -X PATCH "$BASE/api/v1/groups/$groupId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Science (edited)"}'
```

**Body**
```json
{
  "name": "Science (edited)"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Science"
}
```

**Errors:** 404 NOT_FOUND · 409 GROUP_EXISTS

### Delete group

`DELETE /groups/{{groupId}}` · 🔒 token · permission `academic.group.delete`

Soft delete; the name can be used again afterwards.

```bash
curl -X DELETE "$BASE/api/v1/groups/$groupId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND · 409 GROUP_IN_USE

### List subjects

`GET /subjects?page=1&limit=50` · 🔒 token · permission `academic.subject.read`

List filter `q` (name/code). In use → 409 SUBJECT_IN_USE.

```bash
curl -X GET "$BASE/api/v1/subjects?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Physics",
      "code": "PHY",
      "is_active": true
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create subject

`POST /subjects` · 🔒 token · permission `academic.subject.create`

Names are unique per center, ignoring capital letters.

```bash
curl -X POST "$BASE/api/v1/subjects" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Physics","code":"PHY"}'
```

**Body**
```json
{
  "name": "Physics",
  "code": "PHY"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Physics",
  "code": "PHY",
  "is_active": true
}
```

**Errors:** 409 SUBJECT_EXISTS

### Update subject

`PATCH /subjects/{{subjectId}}` · 🔒 token · permission `academic.subject.update`

```bash
curl -X PATCH "$BASE/api/v1/subjects/$subjectId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Physics (edited)"}'
```

**Body**
```json
{
  "name": "Physics (edited)"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Physics",
  "code": "PHY",
  "is_active": true
}
```

**Errors:** 404 NOT_FOUND · 409 SUBJECT_EXISTS

### Delete subject

`DELETE /subjects/{{subjectId}}` · 🔒 token · permission `academic.subject.delete`

Soft delete; the name can be used again afterwards.

```bash
curl -X DELETE "$BASE/api/v1/subjects/$subjectId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND · 409 SUBJECT_IN_USE

### List courses

`GET /courses?page=1&limit=50` · 🔒 token · permission `academic.course.read`

Structure only in Phase 1. `subject_id` / `class_id` must belong to the same center (422 VALIDATION_ERROR otherwise). List filters: `class_id`, `subject_id`, `q`.

```bash
curl -X GET "$BASE/api/v1/courses?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Physics — Class 9",
      "subject_id": "uuid",
      "class_id": "uuid",
      "description": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create course

`POST /courses` · 🔒 token · permission `academic.course.create`

Names are unique per center, ignoring capital letters.

```bash
curl -X POST "$BASE/api/v1/courses" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Physics — Class 9","subject_id":"{{subjectId}}","class_id":"{{classId}}"}'
```

**Body**
```json
{
  "name": "Physics — Class 9",
  "subject_id": "{{subjectId}}",
  "class_id": "{{classId}}"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Physics — Class 9",
  "subject_id": "uuid",
  "class_id": "uuid",
  "description": null
}
```

**Errors:** 409 COURSE_EXISTS

### Update course

`PATCH /courses/{{courseId}}` · 🔒 token · permission `academic.course.update`

```bash
curl -X PATCH "$BASE/api/v1/courses/$courseId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Physics — Class 9 (edited)"}'
```

**Body**
```json
{
  "name": "Physics — Class 9 (edited)"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Physics — Class 9",
  "subject_id": "uuid",
  "class_id": "uuid",
  "description": null
}
```

**Errors:** 404 NOT_FOUND · 409 COURSE_EXISTS

### Delete course

`DELETE /courses/{{courseId}}` · 🔒 token · permission `academic.course.delete`

Soft delete; the name can be used again afterwards.

```bash
curl -X DELETE "$BASE/api/v1/courses/$courseId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### List classes

`GET /classes?level_id={{educationLevelId}}&q=class 9&active=true&page=1&limit=50` · 🔒 token · permission `academic.class.read`

```bash
curl -X GET "$BASE/api/v1/classes?level_id={{educationLevelId}}&q=class 9&active=true&page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Class 9",
      "code": "C9",
      "level_id": "uuid",
      "level_name": "Secondary",
      "sort_order": 9,
      "medium": null,
      "curriculum": null,
      "is_active": true,
      "subject_count": 9
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create class

`POST /classes` · 🔒 token · permission `academic.class.create`

Name is unique per medium (the same class can exist in Bangla and English medium).

```bash
curl -X POST "$BASE/api/v1/classes" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Class 9","level_id":"{{educationLevelId}}","code":"C9","sort_order":9,"medium":"bangla","curriculum":"nctb"}'
```

**Body**
```json
{
  "name": "Class 9",
  "level_id": "{{educationLevelId}}",
  "code": "C9",
  "sort_order": 9,
  "medium": "bangla",
  "curriculum": "nctb"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Class 9",
  "level_name": "Secondary",
  "subjects": []
}
```

**Errors:** 409 CLASS_EXISTS · 422 VALIDATION_ERROR (level of another center)

### Get class (with its subjects)

`GET /classes/{{classId}}` · 🔒 token · permission `academic.class.read`

```bash
curl -X GET "$BASE/api/v1/classes/$classId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Class 9",
  "subjects": [
    {
      "subject_id": "uuid",
      "subject_name": "Physics",
      "group_id": "uuid",
      "group_name": "Science"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Update class

`PATCH /classes/{{classId}}` · 🔒 token · permission `academic.class.update`

```bash
curl -X PATCH "$BASE/api/v1/classes/$classId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Class IX","is_active":true}'
```

**Body**
```json
{
  "name": "Class IX",
  "is_active": true
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Class IX"
}
```

### Delete class

`DELETE /classes/{{classId}}` · 🔒 token · permission `academic.class.delete`

```bash
curl -X DELETE "$BASE/api/v1/classes/$classId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 409 CLASS_IN_USE (it still has batches)

### Set the subjects of a class

`PUT /classes/{{classId}}/subjects` · 🔒 token · permission `academic.class.update`

Replaces the whole list. `group_id` = only for that group (omit = every group).

```bash
curl -X PUT "$BASE/api/v1/classes/$classId/subjects" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"subjects":[{"subject_id":"{{subjectId}}","group_id":"{{groupId}}"},{"subject_id":"uuid"}]}'
```

**Body**
```json
{
  "subjects": [
    {
      "subject_id": "{{subjectId}}",
      "group_id": "{{groupId}}"
    },
    {
      "subject_id": "uuid"
    }
  ]
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Class 9",
  "subjects": [
    {
      "subject_id": "uuid",
      "subject_name": "Physics",
      "group_id": "uuid",
      "group_name": "Science"
    }
  ]
}
```

**Errors:** 422 VALIDATION_ERROR (subject listed twice / not found)

### List classrooms of a branch

`GET /branches/{{branchId}}/classrooms` · 🔒 token · permission `academic.classroom.read`

```bash
curl -X GET "$BASE/api/v1/branches/$branchId/classrooms" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "branch_id": "uuid",
      "name": "Room 1",
      "capacity": 30,
      "is_online": false,
      "is_active": true
    }
  ]
}
```

### Add classroom

`POST /branches/{{branchId}}/classrooms` · 🔒 token · permission `academic.classroom.create`

```bash
curl -X POST "$BASE/api/v1/branches/$branchId/classrooms" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Room 1","capacity":30,"is_online":false}'
```

**Body**
```json
{
  "name": "Room 1",
  "capacity": 30,
  "is_online": false
}
```

**Response 201**
```json
{
  "id": "uuid",
  "branch_id": "uuid",
  "name": "Room 1",
  "capacity": 30,
  "is_online": false,
  "is_active": true
}
```

**Errors:** 404 NOT_FOUND (branch) · 409 CLASSROOM_EXISTS

### Update classroom

`PATCH /classrooms/{{classroomId}}` · 🔒 token · permission `academic.classroom.update`

```bash
curl -X PATCH "$BASE/api/v1/classrooms/$classroomId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"capacity":40,"is_active":true}'
```

**Body**
```json
{
  "capacity": 40,
  "is_active": true
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Room 1",
  "capacity": 40
}
```

### Delete classroom

`DELETE /classrooms/{{classroomId}}` · 🔒 token · permission `academic.classroom.delete`

```bash
curl -X DELETE "$BASE/api/v1/classrooms/$classroomId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### List batches

`GET /batches?class_id={{classId}}&status=open,running&mode=hybrid&q=morning&page=1&limit=20` · 🔒 token · permission `academic.batch.read`

Filters: `branch_id, class_id, session_id, subject_id, status` (comma list, e.g. `open,running`), `mode`, `q` (name/code). Newest first.

```bash
curl -X GET "$BASE/api/v1/batches?class_id={{classId}}&status=open,running&mode=hybrid&q=morning&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Morning",
      "code": "M-9",
      "status": "open",
      "mode": "offline",
      "class_format": "group",
      "capacity": 25,
      "enrolled": 0,
      "class_name": "Class 9",
      "branch_name": "Main Branch",
      "session_name": "2026",
      "subject_count": 3,
      "start_date": "2027-01-05",
      "end_date": "2027-06-30"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Create batch

`POST /batches` · 🔒 token · permission `academic.batch.create`

Starts as `draft`. `code` is stored upper-case and is unique per center. `class_format: one_to_one` always has exactly 1 seat. `online_link` is only for online/hybrid. Every referenced id must belong to this center.

```bash
curl -X POST "$BASE/api/v1/batches" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Morning","code":"M-9","class_id":"{{classId}}","group_id":"{{groupId}}","branch_id":"{{branchId}}","session_id":"{{academicSessionId}}","mode":"offline","class_format":"group","capacity":25,"start_date":"2027-01-05","end_date":"2027-06-30","subject_ids":["{{subjectId}}"]}'
```

**Body**
```json
{
  "name": "Morning",
  "code": "M-9",
  "class_id": "{{classId}}",
  "group_id": "{{groupId}}",
  "branch_id": "{{branchId}}",
  "session_id": "{{academicSessionId}}",
  "mode": "offline",
  "class_format": "group",
  "capacity": 25,
  "start_date": "2027-01-05",
  "end_date": "2027-06-30",
  "subject_ids": [
    "{{subjectId}}"
  ]
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Morning",
  "code": "M-9",
  "status": "draft",
  "capacity": 25,
  "enrolled": 0,
  "available": 25,
  "subjects": [
    {
      "subject_id": "uuid",
      "subject_name": "Physics"
    }
  ]
}
```

**Errors:** 409 BATCH_CODE_EXISTS · 422 VALIDATION_ERROR (dates, seats, link, ids of another center)

### Get batch

`GET /batches/{{batchId}}` · 🔒 token · permission `academic.batch.read`

```bash
curl -X GET "$BASE/api/v1/batches/$batchId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Morning",
  "status": "draft",
  "class_name": "Class 9",
  "subjects": [],
  "enrolled": 0,
  "available": 25
}
```

**Errors:** 404 NOT_FOUND

### Update batch

`PATCH /batches/{{batchId}}` · 🔒 token · permission `academic.batch.update`

Partial update (send `null` to clear an optional field). Completed or cancelled batches are locked.

```bash
curl -X PATCH "$BASE/api/v1/batches/$batchId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Morning A","capacity":30}'
```

**Body**
```json
{
  "name": "Morning A",
  "capacity": 30
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Morning A",
  "capacity": 30
}
```

**Errors:** 422 BATCH_CLOSED · 409 BATCH_CODE_EXISTS

### Delete batch

`DELETE /batches/{{batchId}}` · 🔒 token · permission `academic.batch.delete`

Soft delete. Not allowed while open or running (cancel it first), nor while it has students or pending requests.

```bash
curl -X DELETE "$BASE/api/v1/batches/$batchId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 422 BATCH_ACTIVE · 409 BATCH_IN_USE

### Duplicate batch

`POST /batches/{{batchId}}/duplicate` · 🔒 token · permission `academic.batch.create`

Copies the setup, subjects and teachers into a new **draft** batch (`cloned_from_id` = the original). Default name "<name> (copy)" and the next free code ("M-9" → "M-9-2"). Any field below overrides the copy.

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/duplicate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Morning (next year)","code":"M-9-2028","start_date":"2028-01-05","end_date":"2028-06-30","session_id":"uuid"}'
```

**Body**
```json
{
  "name": "Morning (next year)",
  "code": "M-9-2028",
  "start_date": "2028-01-05",
  "end_date": "2028-06-30",
  "session_id": "uuid"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Morning (next year)",
  "code": "M-9-2028",
  "status": "draft",
  "cloned_from_id": "uuid",
  "subjects": []
}
```

**Errors:** 409 BATCH_CODE_EXISTS

### Change batch status

`POST /batches/{{batchId}}/status` · 🔒 token · permission `academic.batch.update`

Allowed moves: draft→open|cancelled · open→running|draft|cancelled · running→completed|cancelled · cancelled→draft · completed is final. Opening/starting needs at least one subject and counts against the plan's open-batch limit (trial 3, basic 10, standard 30, premium unlimited — placeholders).

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/status" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"open"}'
```

**Body**
```json
{
  "status": "open"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "open"
}
```

**Errors:** 422 INVALID_TRANSITION · 422 BATCH_NEEDS_SUBJECT · 403 PLAN_LIMIT_REACHED

### Set the subjects of a batch

`PUT /batches/{{batchId}}/subjects` · 🔒 token · permission `academic.batch.update`

Replaces the list. An open/running batch must keep at least one.

```bash
curl -X PUT "$BASE/api/v1/batches/$batchId/subjects" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"subject_ids":["{{subjectId}}"]}'
```

**Body**
```json
{
  "subject_ids": [
    "{{subjectId}}"
  ]
}
```

**Response 200**
```json
{
  "id": "uuid",
  "subjects": [
    {
      "subject_id": "uuid",
      "subject_name": "Physics"
    }
  ]
}
```

**Errors:** 422 BATCH_NEEDS_SUBJECT

### Batch capacity

`GET /batches/{{batchId}}/capacity` · 🔒 token · permission `academic.batch.read`

`enrolled` = approved enrollments (a pending request holds no seat).

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/capacity" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "batch_id": "uuid",
  "capacity": 25,
  "enrolled": 0,
  "available": 25,
  "is_full": false
}
```

### List starter templates

`GET /academic/templates` · 🔒 token · permission `academic.class.read`

```bash
curl -X GET "$BASE/api/v1/academic/templates" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "code": "nctb",
      "name": "Bangladesh school structure (NCTB, Class 1–12)",
      "description": "…",
      "levels": 4,
      "classes": 12,
      "groups": 3,
      "subjects": 20
    }
  ]
}
```

### Import a starter template

`POST /academic/templates/apply` · 🔒 token · permission `academic.class.create`

Adds levels, Class 1–12, groups, subjects and each class's subjects. Safe to run again: anything with the same name is kept ("skipped"). Can also be chosen at registration (`starter_template: "nctb"`).

```bash
curl -X POST "$BASE/api/v1/academic/templates/apply" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"template":"nctb"}'
```

**Body**
```json
{
  "template": "nctb"
}
```

**Response 200**
```json
{
  "template": "nctb",
  "levels": {
    "created": 4,
    "skipped": 0
  },
  "classes": {
    "created": 12,
    "skipped": 0
  },
  "groups": {
    "created": 3,
    "skipped": 0
  },
  "subjects": {
    "created": 20,
    "skipped": 0
  },
  "class_subjects": {
    "created": 111,
    "skipped": 0
  }
}
```

**Errors:** 404 UNKNOWN_TEMPLATE

## 9c. People & enrollment (students, guardians, teachers, enrollments, waiting list)

### List students

`GET /students?q=rahim&status=active&class_id={{classId}}&page=1&limit=20` · 🔒 token · permission `students.student.read`

Filters: `q` (name, phone or ID — Bangla names work), `status` (comma list), `class_id`, `branch_id`, `batch_id` (approved students of that batch). Newest first. **Scoped:** a teacher sees only students of batches they teach, a guardian/student only their own, branch-scoped staff only their branches.

```bash
curl -X GET "$BASE/api/v1/students?q=rahim&status=active&class_id={{classId}}&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "student_code": "STU-2026-0001",
      "name": "Rahim Uddin",
      "phone": "+8801712345678",
      "status": "active",
      "class_name": "Class 9",
      "qr_token": "32 hex chars"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Add student

`POST /students` · 🔒 token · permission `students.student.create`

The ID is generated from the center's `numbering.formats.student_id` (default `STU-{YYYY}-{SEQ:4}`); numbers are never reused. A QR token is created. Optional `guardian` creates (or links an existing `guardian_id`) and marks them primary. Phones are normalized.

```bash
curl -X POST "$BASE/api/v1/students" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Rahim Uddin","phone":"01712345678","gender":"male","date_of_birth":"2010-05-01","class_id":"{{classId}}","school_name":"Dhaka College","guardian":{"name":"Abul Uddin","phone":"01712000111","relation":"father"}}'
```

**Body**
```json
{
  "name": "Rahim Uddin",
  "phone": "01712345678",
  "gender": "male",
  "date_of_birth": "2010-05-01",
  "class_id": "{{classId}}",
  "school_name": "Dhaka College",
  "guardian": {
    "name": "Abul Uddin",
    "phone": "01712000111",
    "relation": "father"
  }
}
```

**Response 201**
```json
{
  "id": "uuid",
  "student_code": "STU-2026-0001",
  "name": "Rahim Uddin",
  "guardians": [
    {
      "id": "uuid",
      "name": "Abul Uddin",
      "relation": "father",
      "is_primary": true
    }
  ],
  "enrollments": []
}
```

**Errors:** 422 VALIDATION_ERROR (phone, date of birth, class/branch of another center)

### Get student

`GET /students/{{studentId}}` · 🔒 token · permission `students.student.read`

```bash
curl -X GET "$BASE/api/v1/students/$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Rahim Uddin",
  "guardians": [],
  "enrollments": [
    {
      "id": "uuid",
      "status": "approved",
      "batch_name": "Morning",
      "batch_code": "M-9"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND · 403 GUARDIAN_NOT_LINKED

### Update student

`PATCH /students/{{studentId}}` · 🔒 token · permission `students.student.update`

```bash
curl -X PATCH "$BASE/api/v1/students/$studentId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"school_name":"Dhaka College","address":"Mirpur"}'
```

**Body**
```json
{
  "school_name": "Dhaka College",
  "address": "Mirpur"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "school_name": "Dhaka College"
}
```

**Errors:** 422 VALIDATION_ERROR

### Change student status

`POST /students/{{studentId}}/status` · 🔒 token · permission `students.student.update`

`active | inactive | suspended | alumni`. Anything but active cancels the student's pending requests.

```bash
curl -X POST "$BASE/api/v1/students/$studentId/status" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"inactive"}'
```

**Body**
```json
{
  "status": "inactive"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "inactive"
}
```

### New QR token

`POST /students/{{studentId}}/qr-token` · 🔒 token · permission `students.student.update`

Replaces the QR token (old printed cards stop working).

```bash
curl -X POST "$BASE/api/v1/students/$studentId/qr-token" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "qr_token": "32 hex chars"
}
```

### Delete student (soft)

`DELETE /students/{{studentId}}` · 🔒 token · permission `students.student.delete`

Not while enrolled or with a pending request. Unlinks guardians.

```bash
curl -X DELETE "$BASE/api/v1/students/$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 409 STUDENT_HAS_ENROLLMENTS

### Link a guardian

`POST /students/{{studentId}}/guardians` · 🔒 token · permission `students.guardian.update`

Emits `guardian.link.changed` (`linked: true`). The first guardian is primary; `is_primary: true` moves the flag.

```bash
curl -X POST "$BASE/api/v1/students/$studentId/guardians" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"guardian_id":"{{guardianId}}","relation":"mother","is_primary":false}'
```

**Body**
```json
{
  "guardian_id": "{{guardianId}}",
  "relation": "mother",
  "is_primary": false
}
```

**Response 200**
```json
{
  "id": "uuid",
  "guardians": []
}
```

**Errors:** 422 VALIDATION_ERROR (guardian of another center)

### Unlink a guardian

`DELETE /students/{{studentId}}/guardians/{{guardianId}}` · 🔒 token · permission `students.guardian.update`

Emits `guardian.link.changed` (`linked: false`).

```bash
curl -X DELETE "$BASE/api/v1/students/$studentId/guardians/$guardianId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "guardians": []
}
```

**Errors:** 404 NOT_FOUND

### List guardians

`GET /guardians?q=01712` · 🔒 token · permission `students.guardian.read`

```bash
curl -X GET "$BASE/api/v1/guardians?q=01712" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Abul Uddin",
      "phone": "+8801712000111",
      "student_count": 1
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Add guardian

`POST /guardians` · 🔒 token · permission `students.guardian.create`

```bash
curl -X POST "$BASE/api/v1/guardians" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Rokeya Begum","phone":"01712000222","email":"r@example.com","occupation":"Teacher"}'
```

**Body**
```json
{
  "name": "Rokeya Begum",
  "phone": "01712000222",
  "email": "r@example.com",
  "occupation": "Teacher"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Rokeya Begum",
  "students": []
}
```

### Get guardian

`GET /guardians/{{guardianId}}` · 🔒 token · permission `students.guardian.read`

```bash
curl -X GET "$BASE/api/v1/guardians/$guardianId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Rokeya Begum",
  "students": [
    {
      "id": "uuid",
      "name": "Rahim Uddin",
      "relation": "mother"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Invite a guardian to sign in

`POST /guardians/{{guardianId}}/invite` · 🔒 token · permission `guardians.account.create`

Auth creates the guardian login (role `guardian`) and sends an invite code by SMS/email; the guardian then sets a password at `/auth/invite/accept`. Needs a phone or an email on the guardian record (422 otherwise). Calling it again re-sends the code while the invite is still pending. Every existing child link is announced again (`guardian.link.changed`) so the guardian's token lists the children. The record keeps the account id in `user_id`.

```bash
curl -X POST "$BASE/api/v1/guardians/$guardianId/invite" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "guardian_id": "uuid",
  "user_id": "uuid",
  "status": "invited",
  "resent": false
}
```

**Errors:** 409 ACCOUNT_ACTIVE (already signed up) · 409 USER_EXISTS (phone/email used by another account) · 422 VALIDATION_ERROR (no phone or email)

### Invite a student to sign in

`POST /students/{{studentId}}/invite` · 🔒 token · permission `students.student.update`

Same as the guardian/teacher invite: needs an email (or phone) on the student; Auth creates the login (role `student`, linked to this record) and emails the invite code. A young student without an email simply has no login — the guardian is the account. The record keeps the account id in `user_id`.

```bash
curl -X POST "$BASE/api/v1/students/$studentId/invite" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "student_id": "uuid",
  "user_id": "uuid",
  "status": "invited",
  "resent": false
}
```

**Errors:** 409 ACCOUNT_ACTIVE · 409 USER_EXISTS · 422 VALIDATION_ERROR (no phone or email)

### My own record (student)

`GET /student/me` · 🔒 token

For student accounts only (403 otherwise): the signed-in student's own record with class, approved/requested batches, guardian names (no phone/email), photo link. No notes, QR token or address. Read live: the record must still point at this account.

```bash
curl -X GET "$BASE/api/v1/student/me" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "student_code": "STU-2026-0001",
  "name": "Rahim Uddin",
  "class_name": "Class 9",
  "enrollments": [
    {
      "batch_name": "Math Morning",
      "batch_code": "MATH-AM",
      "status": "approved"
    }
  ],
  "guardians": [
    {
      "name": "Abul Uddin",
      "relation": "father",
      "is_primary": true
    }
  ]
}
```

**Errors:** 403 FORBIDDEN · 404 NOT_FOUND

### My children (guardian)

`GET /guardian/children` · 🔒 token

For guardian accounts only (403 otherwise): the students linked to MY account, with class and current batches. Read live from the database, so an unlink takes effect immediately, even before the access token expires.

```bash
curl -X GET "$BASE/api/v1/guardian/children" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "student_code": "STU-2026-0001",
      "name": "Rahim Uddin",
      "status": "active",
      "class_name": "Class 9",
      "relation": "father",
      "is_primary": true,
      "batches": [
        {
          "id": "uuid",
          "name": "Math Morning",
          "code": "MATH-AM"
        }
      ]
    }
  ]
}
```

**Errors:** 403 FORBIDDEN (not a guardian account)

### One of my children (guardian)

`GET /guardian/children/{{studentId}}` · 🔒 token

Detail of a linked child. Staff-only fields (notes, QR token) and other guardians' contact details are left out.

```bash
curl -X GET "$BASE/api/v1/guardian/children/$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Rahim Uddin",
  "student_code": "STU-2026-0001",
  "guardians": [
    {
      "name": "Abul Uddin",
      "relation": "father",
      "is_primary": true
    }
  ],
  "enrollments": []
}
```

**Errors:** 403 GUARDIAN_NOT_LINKED

### Update guardian

`PATCH /guardians/{{guardianId}}` · 🔒 token · permission `students.guardian.update`

```bash
curl -X PATCH "$BASE/api/v1/guardians/$guardianId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"phone":"01712000333"}'
```

**Body**
```json
{
  "phone": "01712000333"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "phone": "+8801712000333"
}
```

### Delete guardian

`DELETE /guardians/{{guardianId}}` · 🔒 token · permission `students.guardian.update`

Removes all links (emits `guardian.link.changed` for each).

```bash
curl -X DELETE "$BASE/api/v1/guardians/$guardianId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### List teachers

`GET /teachers?q=karim&employment_type=part_time` · 🔒 token · permission `teachers.teacher.read`

Filters: `q`, `status`, `employment_type`, `subject_id`, `branch_id`. Rows include `subject_names` and `batch_count` (open/running batches).

```bash
curl -X GET "$BASE/api/v1/teachers?q=karim&employment_type=part_time" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "teacher_code": "TCH-001",
      "name": "Karim Sir",
      "employment_type": "part_time",
      "status": "active",
      "subject_names": [
        "Mathematics"
      ],
      "batch_count": 1
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Add teacher

`POST /teachers` · 🔒 token · permission `teachers.teacher.create`

ID like `TCH-001` (format `numbering.formats.teacher_id`, default `TCH-{SEQ:3}`). `availability` weekday 0 = Sunday, `HH:mm`, end after start. Subjects and branches must belong to this center.

```bash
curl -X POST "$BASE/api/v1/teachers" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Karim Sir","phone":"01911222333","qualification":"MSc Maths","employment_type":"part_time","joining_date":"2026-01-10","subject_ids":["{{subjectId}}"],"branch_ids":["{{branchId}}"],"availability":[{"weekday":1,"start_time":"16:00","end_time":"20:00"}]}'
```

**Body**
```json
{
  "name": "Karim Sir",
  "phone": "01911222333",
  "qualification": "MSc Maths",
  "employment_type": "part_time",
  "joining_date": "2026-01-10",
  "subject_ids": [
    "{{subjectId}}"
  ],
  "branch_ids": [
    "{{branchId}}"
  ],
  "availability": [
    {
      "weekday": 1,
      "start_time": "16:00",
      "end_time": "20:00"
    }
  ]
}
```

**Response 201**
```json
{
  "id": "uuid",
  "teacher_code": "TCH-001",
  "name": "Karim Sir",
  "subjects": [
    {
      "id": "uuid",
      "name": "Mathematics"
    }
  ],
  "branches": [],
  "availability": [
    {
      "weekday": 1,
      "start_time": "16:00",
      "end_time": "20:00"
    }
  ]
}
```

**Errors:** 422 VALIDATION_ERROR

### Get teacher

`GET /teachers/{{teacherId}}` · 🔒 token · permission `teachers.teacher.read`

```bash
curl -X GET "$BASE/api/v1/teachers/$teacherId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Karim Sir",
  "subjects": [],
  "branches": [],
  "availability": []
}
```

**Errors:** 404 NOT_FOUND

### Update teacher

`PATCH /teachers/{{teacherId}}` · 🔒 token · permission `teachers.teacher.update`

Sending `subject_ids`, `branch_ids` or `availability` replaces that list. `status`: active | inactive.

```bash
curl -X PATCH "$BASE/api/v1/teachers/$teacherId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"qualification":"MSc, B.Ed","status":"active","subject_ids":["{{subjectId}}"]}'
```

**Body**
```json
{
  "qualification": "MSc, B.Ed",
  "status": "active",
  "subject_ids": [
    "{{subjectId}}"
  ]
}
```

**Response 200**
```json
{
  "id": "uuid",
  "qualification": "MSc, B.Ed"
}
```

### Delete teacher (soft)

`DELETE /teachers/{{teacherId}}` · 🔒 token · permission `teachers.teacher.delete`

Not while assigned to a draft, open or running batch.

```bash
curl -X DELETE "$BASE/api/v1/teachers/$teacherId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 409 TEACHER_IN_USE

### Teacher workload

`GET /teachers/{{teacherId}}/workload` · 🔒 token · permission `teachers.teacher.read`

```bash
curl -X GET "$BASE/api/v1/teachers/$teacherId/workload" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "teacher_id": "uuid",
  "batch_count": 2,
  "student_count": 31,
  "available_hours_per_week": 6,
  "batches": [
    {
      "id": "uuid",
      "name": "Morning",
      "code": "M-9",
      "status": "open",
      "role": "primary",
      "subject_name": "Mathematics",
      "enrolled": 18
    }
  ]
}
```

### Student photo — 1) ask for an upload

`POST /students/{{studentId}}/photo` · 🔒 token · permission `students.student.update`

Same three steps as the logo: this call reserves the file and returns a short-lived signed upload (`upload.method` PUT or POST, `url`, `headers`/`fields`); 2) the browser sends the bytes straight to storage; 3) call `/photo/complete`. PNG, JPEG or WebP, up to 2 MB. The student must belong to this center (404 otherwise).

```bash
curl -X POST "$BASE/api/v1/students/$studentId/photo" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content_type":"image/png","size_bytes":48213}'
```

**Body**
```json
{
  "content_type": "image/png",
  "size_bytes": 48213
}
```

**Response 201**
```json
{
  "file_id": "uuid",
  "upload": {
    "method": "PUT",
    "url": "https://storage/…",
    "headers": {
      "Content-Type": "image/png"
    },
    "expires_in": 600
  }
}
```

**Errors:** 422 FILE_TYPE · 422 FILE_TOO_LARGE · 503 STORAGE_UNAVAILABLE

### Student photo — 3) complete

`POST /students/{{studentId}}/photo/complete` · 🔒 token · permission `students.student.update`

Checks the stored object (size and type must match what was declared), attaches it and removes the previous photo. A file reserved for another person or kind is `404`. The student record then returns `photo_url` as a short-lived signed link (also in `/guardian/children/{id}`).

```bash
curl -X POST "$BASE/api/v1/students/$studentId/photo/complete" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"file_id":"{{fileId}}"}'
```

**Body**
```json
{
  "file_id": "{{fileId}}"
}
```

**Response 200**
```json
{
  "photo_url": "https://storage/…?signature"
}
```

**Errors:** 409 UPLOAD_MISSING · 422 UPLOAD_MISMATCH · 404 NOT_FOUND

### Remove student photo

`DELETE /students/{{studentId}}/photo` · 🔒 token · permission `students.student.update`

Harmless when there is no photo.

```bash
curl -X DELETE "$BASE/api/v1/students/$studentId/photo" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### Teacher photo — 1) ask for an upload

`POST /teachers/{{teacherId}}/photo` · 🔒 token · permission `teachers.teacher.update`

Same as the student photo.

```bash
curl -X POST "$BASE/api/v1/teachers/$teacherId/photo" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content_type":"image/jpeg","size_bytes":30211}'
```

**Body**
```json
{
  "content_type": "image/jpeg",
  "size_bytes": 30211
}
```

**Response 201**
```json
{
  "file_id": "uuid",
  "upload": {
    "method": "PUT",
    "url": "https://storage/…",
    "expires_in": 600
  }
}
```

### Teacher photo — 3) complete

`POST /teachers/{{teacherId}}/photo/complete` · 🔒 token · permission `teachers.teacher.update`

```bash
curl -X POST "$BASE/api/v1/teachers/$teacherId/photo/complete" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"file_id":"{{fileId}}"}'
```

**Body**
```json
{
  "file_id": "{{fileId}}"
}
```

**Response 200**
```json
{
  "photo_url": "https://storage/…?signature"
}
```

### Remove teacher photo

`DELETE /teachers/{{teacherId}}/photo` · 🔒 token · permission `teachers.teacher.update`

```bash
curl -X DELETE "$BASE/api/v1/teachers/$teacherId/photo" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

### Student import template

`GET /students/import/template` · 🔒 token · permission `students.student.create`

CSV with only the header row (UTF-8 with BOM so Excel shows Bangla). Columns: `name`* `phone` `email` `gender` `date_of_birth` `class` `branch` `school_name` `address` `guardian_name` `guardian_phone` `guardian_relation`. Header names are case-insensitive; common aliases (`mobile`, `dob`, `parent_name` …) work.

```bash
curl -X GET "$BASE/api/v1/students/import/template" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "text/csv": "name,phone,email,gender,date_of_birth,class,branch,school_name,address,guardian_name,guardian_phone,guardian_relation"
}
```

### Import students (CSV)

`POST /students/import` · 🔒 token · permission `students.student.create`

Send the CSV text. Only the header/size is checked now; the file is imported by a background job (`202`, poll `/import-jobs/{id}`). Rows go through the normal create path (ID formats, validation, events). `class`/`branch` are matched by name (branch also by code); dates are `2010-05-01` or day-first `01/05/2010`; `gender` male/female/other; `guardian_relation` father/mother/guardian/sibling/other. A guardian whose phone already exists is linked, not duplicated (brothers and sisters share one). A row that repeats an existing student (same name + phone) is rejected. Bad rows never stop the others. Max 10 000 rows / 8 MB. The progress survives a restart (the job resumes after the last saved row).

```bash
curl -X POST "$BASE/api/v1/students/import" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"name,phone,class\nRahim Uddin,01712345678,Class 9","file_name":"students.csv"}'
```

**Body**
```json
{
  "content": "name,phone,class\nRahim Uddin,01712345678,Class 9",
  "file_name": "students.csv"
}
```

**Response 202**
```json
{
  "id": "uuid",
  "kind": "student",
  "status": "queued",
  "total_rows": 1,
  "processed_rows": 0,
  "created_count": 0,
  "error_count": 0,
  "ignored_columns": []
}
```

**Errors:** 422 IMPORT_NO_NAME_COLUMN · 422 IMPORT_TOO_MANY_ROWS · 422 VALIDATION_ERROR (empty file / header only) · 413 PAYLOAD_TOO_LARGE

### Teacher import template

`GET /teachers/import/template` · 🔒 token · permission `teachers.teacher.create`

Header-only CSV: `name`* `phone` `email` `gender` `qualification` `employment_type` (full_time/part_time/visiting) `joining_date` `subjects` `branches` (several names separated by `;` or `|`).

```bash
curl -X GET "$BASE/api/v1/teachers/import/template" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "text/csv": "name,phone,email,gender,qualification,employment_type,joining_date,subjects,branches"
}
```

### Import teachers (CSV)

`POST /teachers/import` · 🔒 token · permission `teachers.teacher.create`

Same job mechanism as the student import. Unknown subject or branch names are reported per row.

```bash
curl -X POST "$BASE/api/v1/teachers/import" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"name,phone,subjects\nMs Sultana,01811000001,Maths;Physics"}'
```

**Body**
```json
{
  "content": "name,phone,subjects\nMs Sultana,01811000001,Maths;Physics"
}
```

**Response 202**
```json
{
  "id": "uuid",
  "kind": "teacher",
  "status": "queued",
  "total_rows": 1
}
```

### Import jobs (recent)

`GET /import-jobs` · 🔒 token

The latest 20 import jobs of this center — only the kinds the caller may read (`students.student.read` / `teachers.teacher.read`).

```bash
curl -X GET "$BASE/api/v1/import-jobs" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "kind": "student",
      "status": "done",
      "total_rows": 5000,
      "processed_rows": 5000,
      "created_count": 4990,
      "error_count": 10
    }
  ]
}
```

### Import job status + row errors

`GET /import-jobs/{{importJobId}}` · 🔒 token

`status`: queued → running → done | failed. `errors` lists the first 200 problem rows (`row` = line number in the file, header = line 1).

```bash
curl -X GET "$BASE/api/v1/import-jobs/$importJobId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "kind": "student",
  "status": "done",
  "total_rows": 3,
  "processed_rows": 3,
  "created_count": 2,
  "error_count": 1,
  "errors": [
    {
      "row": 3,
      "field": "class",
      "message": "Class \"Class 99\" does not exist in this center"
    }
  ]
}
```

**Errors:** 403 FORBIDDEN (no read permission for that kind) · 404 NOT_FOUND

### Import error report (CSV)

`GET /import-jobs/{{importJobId}}/errors.csv` · 🔒 token

The rows that failed, exactly as uploaded, plus an `error` column — fix them and upload again (stores up to 1 000 problem rows).

```bash
curl -X GET "$BASE/api/v1/import-jobs/$importJobId/errors.csv" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "text/csv": "name,phone,class,error"
}
```

### Bulk action on students

`POST /students/bulk` · 🔒 token · permission `students.student.update (status) / students.enrollment.create (enroll)`

Up to 500 ids. `action: status` sets the status (pending requests are cancelled when not active); `action: enroll` creates seat REQUESTS in `batch_id` (approval is still needed). Each student is handled on its own — its own data-scope check and rules — so the answer lists one outcome per student and `200` is returned even when some fail. Recorded in the audit trail.

```bash
curl -X POST "$BASE/api/v1/students/bulk" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"ids":["{{studentId}}"],"action":"status","status":"inactive"}'
```

**Body**
```json
{
  "ids": [
    "{{studentId}}"
  ],
  "action": "status",
  "status": "inactive"
}
```

**Response 200**
```json
{
  "ok_count": 1,
  "error_count": 1,
  "results": [
    {
      "id": "uuid",
      "ok": true
    },
    {
      "id": "uuid",
      "ok": false,
      "code": "NOT_FOUND",
      "message": "Student not found"
    }
  ]
}
```

**Errors:** 400 VALIDATION_ERROR (1–500 ids) · 403 FORBIDDEN

### Export students (CSV)

`GET /students/export?status=active` · 🔒 token · permission `students.student.export`

Same filters as the list (`q`, `status`, `class_id`, `branch_id`, `batch_id`) and the same data scope (a teacher exports only their own students), up to 50 000 rows. Includes the primary guardian and approved batch codes. Cells that a spreadsheet would run as a formula are prefixed with `'`. Every export is written to the audit trail.

```bash
curl -X GET "$BASE/api/v1/students/export?status=active" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "text/csv": "student_id,name,phone,email,gender,date_of_birth,class,branch,school_name,address,status,guardian_name,guardian_phone,guardian_relation,batches"
}
```

### Export teachers (CSV)

`GET /teachers/export` · 🔒 token · permission `teachers.teacher.read`

Filters `q`, `status`, `employment_type`. Audited.

```bash
curl -X GET "$BASE/api/v1/teachers/export" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "text/csv": "teacher_id,name,phone,email,gender,qualification,employment_type,joining_date,status,subjects,branches"
}
```

### Invite a teacher to sign in

`POST /teachers/{{teacherId}}/invite` · 🔒 token · permission `teachers.teacher.update`

Auth creates the teacher login (role `teacher`, linked to this record through `profile_ref_id`) and sends the invite code; the record keeps the account id in `user_id`. From then on the teacher sees only the students of batches they teach. Needs a phone or an email (422 otherwise); calling again re-sends while the invite is pending.

```bash
curl -X POST "$BASE/api/v1/teachers/$teacherId/invite" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "teacher_id": "uuid",
  "user_id": "uuid",
  "status": "invited",
  "resent": false
}
```

**Errors:** 409 ACCOUNT_ACTIVE · 409 USER_EXISTS · 422 VALIDATION_ERROR (no phone or email)

### Batch teachers

`GET /batches/{{batchId}}/teachers` · 🔒 token · permission `academic.batch.read`

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/teachers" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
[
  {
    "teacher_id": "uuid",
    "teacher_name": "Karim Sir",
    "teacher_code": "TCH-001",
    "subject_id": "uuid",
    "subject_name": "Mathematics",
    "role": "primary"
  }
]
```

### Set the teachers of a batch

`PUT /batches/{{batchId}}/teachers` · 🔒 token · permission `academic.batch.update`

Replaces the list. A `subject_id` must be one the batch teaches; the same teacher+subject twice is refused. `role`: primary | assistant.

```bash
curl -X PUT "$BASE/api/v1/batches/$batchId/teachers" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"teachers":[{"teacher_id":"{{teacherId}}","subject_id":"{{subjectId}}","role":"primary"}]}'
```

**Body**
```json
{
  "teachers": [
    {
      "teacher_id": "{{teacherId}}",
      "subject_id": "{{subjectId}}",
      "role": "primary"
    }
  ]
}
```

**Response 200**
```json
[
  {
    "teacher_id": "uuid",
    "role": "primary"
  }
]
```

**Errors:** 422 VALIDATION_ERROR (field `teachers[i].teacher_id` / `.subject_id`)

### Students of a batch

`GET /batches/{{batchId}}/students?limit=10&page=1&q=rahim` · 🔒 token · permission `students.student.read`

Approved enrollments only. A teacher can only open batches they teach. Without `limit` it is the plain list (at most 500). With `limit` (max 50) it is paged: `{ data, meta }`, with `page` and a search `q` (name, code or phone) — use this for screens.

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/students?limit=10&page=1&q=rahim" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
[
  {
    "id": "uuid",
    "name": "Rahim Uddin",
    "student_code": "STU-2026-0001",
    "phone": "+8801712345678",
    "enrollment_id": "uuid",
    "kind": "regular"
  }
]
```

### List enrollments

`GET /enrollments?status=requested&batch_id={{batchId}}` · 🔒 token · permission `students.enrollment.read`

Filters: `status` (comma list), `kind`, `batch_id`, `student_id`. Pending requests come first.

```bash
curl -X GET "$BASE/api/v1/enrollments?status=requested&batch_id={{batchId}}" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "student_name": "Rahim Uddin",
      "student_code": "STU-2026-0001",
      "batch_name": "Morning",
      "batch_code": "M-9",
      "kind": "regular",
      "status": "requested"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Request an enrollment

`POST /enrollments` · 🔒 token · permission `students.enrollment.create`

Always starts as `requested` — **approval is mandatory**. The student must be active, the batch open or running with a free seat, no existing live request, and (if set) under `enrollment.rules.max_batches_per_student`. `trial` / `temporary` need `end_date`. Emits `enrollment.requested`.

```bash
curl -X POST "$BASE/api/v1/enrollments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"{{studentId}}","batch_id":"{{batchId}}","kind":"regular","note":"walk-in"}'
```

**Body**
```json
{
  "student_id": "{{studentId}}",
  "batch_id": "{{batchId}}",
  "kind": "regular",
  "note": "walk-in"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "requested",
  "kind": "regular",
  "history": [
    {
      "from_status": null,
      "to_status": "requested"
    }
  ]
}
```

**Errors:** 409 ENROLLMENT_EXISTS · 409 BATCH_FULL · 422 BATCH_NOT_OPEN · 422 STUDENT_NOT_ACTIVE · 422 MAX_BATCHES_REACHED · 422 VALIDATION_ERROR

### Get enrollment

`GET /enrollments/{{enrollmentId}}` · 🔒 token · permission `students.enrollment.read`

```bash
curl -X GET "$BASE/api/v1/enrollments/$enrollmentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "approved",
  "history": [
    {
      "from_status": "requested",
      "to_status": "approved",
      "actor_id": "uuid",
      "note": "ok",
      "at": "2026-11-09T06:00:00Z"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Approve enrollment

`POST /enrollments/{{enrollmentId}}/approve` · 🔒 token · permission `students.enrollment.approve`

Takes a seat. The batch row is locked, so two approvals can never take the last seat. Emits `enrollment.approved`.

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/approve" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"ok"}'
```

**Body**
```json
{
  "note": "ok"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "approved"
}
```

**Errors:** 409 BATCH_FULL · 422 INVALID_STATUS_CHANGE · 422 BATCH_NOT_OPEN

### Reject enrollment

`POST /enrollments/{{enrollmentId}}/reject` · 🔒 token · permission `students.enrollment.approve`

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/reject" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"No seat this term"}'
```

**Body**
```json
{
  "note": "No seat this term"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "rejected"
}
```

**Errors:** 422 INVALID_STATUS_CHANGE

### Cancel a request

`POST /enrollments/{{enrollmentId}}/cancel` · 🔒 token · permission `students.enrollment.update`

Only while `requested`.

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/cancel" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "cancelled"
}
```

**Errors:** 422 INVALID_STATUS_CHANGE

### Withdraw a student

`POST /enrollments/{{enrollmentId}}/withdraw` · 🔒 token · permission `students.enrollment.update`

Only while `approved`; frees the seat. Emits `enrollment.withdrawn`.

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/withdraw" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"moved away"}'
```

**Body**
```json
{
  "note": "moved away"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "withdrawn"
}
```

**Errors:** 422 INVALID_STATUS_CHANGE

### Transfer to another batch

`POST /enrollments/{{enrollmentId}}/transfer` · 🔒 token · permission `students.enrollment.approve`

Old enrollment → `transferred`; a new **approved** one is created in the target batch (`from_enrollment_id` = old). Returns the new enrollment. Emits `enrollment.transferred`.

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/transfer" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"to_batch_id":"uuid","note":"new timing"}'
```

**Body**
```json
{
  "to_batch_id": "uuid",
  "note": "new timing"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "approved",
  "batch_id": "uuid",
  "from_enrollment_id": "uuid"
}
```

**Errors:** 409 BATCH_FULL · 409 ENROLLMENT_EXISTS · 422 BATCH_NOT_OPEN · 422 VALIDATION_ERROR

### Enroll again

`POST /enrollments/{{enrollmentId}}/re-enroll` · 🔒 token · permission `students.enrollment.create`

For a rejected, cancelled or withdrawn enrollment: creates a fresh **request** (still needs approval).

```bash
curl -X POST "$BASE/api/v1/enrollments/$enrollmentId/re-enroll" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"back again"}'
```

**Body**
```json
{
  "note": "back again"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "requested",
  "from_enrollment_id": "uuid"
}
```

**Errors:** 422 INVALID_STATUS_CHANGE · 409 BATCH_FULL

### Waiting list of a batch

`GET /batches/{{batchId}}/waiting-list?limit=5&page=1&q=karim` · 🔒 token · permission `students.enrollment.read`

First come, first served; `position` is always the place in the whole queue. Without `limit` it is the plain list (at most 500). With `limit` (max 50) it is paged `{ data, meta }`, with `page` and a search `q` (name, code or phone).

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/waiting-list?limit=5&page=1&q=karim" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
[
  {
    "id": "uuid",
    "student_name": "Karim Ahmed",
    "student_code": "STU-2026-0002",
    "position": 1
  }
]
```

### Add to waiting list

`POST /batches/{{batchId}}/waiting-list` · 🔒 token · permission `students.enrollment.create`

Returns the whole list. Can be switched off with `enrollment.rules.allow_waitlist: false`.

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/waiting-list" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"{{studentId}}","note":"call when a seat opens"}'
```

**Body**
```json
{
  "student_id": "{{studentId}}",
  "note": "call when a seat opens"
}
```

**Response 201**
```json
[
  {
    "id": "uuid",
    "position": 1
  }
]
```

**Errors:** 409 ALREADY_WAITING · 409 ENROLLMENT_EXISTS · 422 WAITLIST_DISABLED · 422 BATCH_NOT_OPEN

### Remove from waiting list

`DELETE /waiting-list/{{waitingId}}` · 🔒 token · permission `students.enrollment.update`

```bash
curl -X DELETE "$BASE/api/v1/waiting-list/$waitingId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Promote from waiting list

`POST /waiting-list/{{waitingId}}/promote` · 🔒 token · permission `students.enrollment.create`

Needs a free seat. Creates an enrollment **request** (approval is still required) and marks the entry promoted.

```bash
curl -X POST "$BASE/api/v1/waiting-list/$waitingId/promote" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "requested"
}
```

**Errors:** 409 BATCH_FULL · 404 NOT_FOUND

## 10. Platform admin (platform team only)

### Platform analytics

`GET /platform/analytics?months=12` · 🔒 token · permission `platform.tenant.read`

Platform team only. Everything the platform dashboard draws: money (revenue by month, 30-day revenue vs the 30 days before, estimated monthly recurring value, revenue by plan / payment channel / card), growth (centers over time, new per month), the mix (plans, status, type, district, business model, center size), usage (students, teachers, open batches, classes and attendance rate in the last 30 days), the biggest centers, plans ending soon and recent payments. `?months=` 3–24 (default 12). Usage is counted center by center, so the answer is cached for 60 seconds.

```bash
curl -X GET "$BASE/api/v1/platform/analytics?months=12" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "generated_at": "2026-12-12T07:00:00Z",
  "months": [
    "2026-11",
    "2026-12"
  ],
  "kpis": {
    "centers_total": 13,
    "centers_active": 13,
    "revenue_30d": 8000,
    "revenue_prev_30d": 0,
    "mrr_estimate": 11643,
    "paying_centers": 6,
    "trial_centers": 7,
    "arpu": 1941,
    "expiring_7d": 0,
    "expiring_30d": 11,
    "students": 423,
    "teachers": 47,
    "batches": 54,
    "classes_30d": 24,
    "attendance_rate_30d": 92
  },
  "series": {
    "revenue": [
      {
        "month": "2026-12",
        "amount": 8000,
        "payments": 4
      }
    ],
    "new_centers": [
      {
        "month": "2026-12",
        "count": 13
      }
    ],
    "total_centers": [
      {
        "month": "2026-12",
        "count": 13
      }
    ]
  },
  "breakdown": {
    "plans": [
      {
        "code": "premium",
        "name": "Premium",
        "price": 3000,
        "centers": 3,
        "monthly_value": 9000
      }
    ],
    "status": [
      {
        "k": "active",
        "n": 13
      }
    ],
    "district": [
      {
        "k": "Dhaka",
        "n": 8
      }
    ],
    "size": [
      {
        "k": "1–25",
        "n": 5
      }
    ]
  },
  "tops": {
    "by_students": [
      {
        "id": "uuid",
        "name": "Sunrise Academy",
        "plan": "Standard",
        "students": 142,
        "teachers": 13,
        "batches": 17
      }
    ],
    "expiring": [],
    "recent_payments": []
  }
}
```

**Errors:** 403 PLATFORM_ONLY

### Platform stats

`GET /platform/stats` · 🔒 token · permission `platform.tenant.read`

Platform team only. A center login (even an owner) gets `403 PLATFORM_ONLY`/`FORBIDDEN`.

```bash
curl -X GET "$BASE/api/v1/platform/stats" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "total": 3,
  "new_last_30_days": 3,
  "by_status": {
    "active": 2,
    "pending": 1
  },
  "by_type": {
    "coaching_center": 3
  },
  "by_plan": {
    "trial": 3
  }
}
```

### List centers

`GET /platform/tenants?status=pending&page=1&limit=20` · 🔒 token · permission `platform.tenant.read`

Pending centers are listed first. Filters: `status` (pending|active|suspended|closed), `type` (coaching_center|solo_tutor), `plan`, `q` (name/code/phone), `page`, `limit`.

```bash
curl -X GET "$BASE/api/v1/platform/tenants?status=pending&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Sunrise Academy",
      "slug": "sunrise-academy",
      "tenant_type": "coaching_center",
      "status": "pending",
      "plan_code": "trial",
      "plan_expires_at": null,
      "phone": "+8801711223344",
      "email": null,
      "created_at": "2026-11-06T06:00:00Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Center detail

`GET /platform/tenants/{{tenantId}}` · 🔒 token · permission `platform.tenant.read`

```bash
curl -X GET "$BASE/api/v1/platform/tenants/$tenantId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "status": "pending",
  "plan_code": "trial",
  "plan_expires_at": null,
  "phone": "+8801711223344",
  "email": null,
  "created_at": "2026-11-06T06:00:00Z",
  "usage": {
    "branches": 1,
    "feature_flags": {
      "multi_branch": false,
      "guardian_portal": true,
      "exams": true
    }
  }
}
```

**Errors:** 404 NOT_FOUND

### Approve center

`POST /platform/tenants/{{tenantId}}/approve` · 🔒 token · permission `platform.tenant.approve`

pending → active. The owner can sign in afterwards. Emits `tenant.approved` (the owner is emailed). Keeps the end date saved at sign-up (restarts the period from now only if that date already passed while the center waited).

```bash
curl -X POST "$BASE/api/v1/platform/tenants/$tenantId/approve" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "status": "active",
  "plan_code": "trial",
  "plan_expires_at": null,
  "phone": "+8801711223344",
  "email": null,
  "created_at": "2026-11-06T06:00:00Z",
  "usage": {
    "branches": 1,
    "feature_flags": {}
  }
}
```

**Errors:** 422 INVALID_TRANSITION (not pending) · 404 NOT_FOUND

### Suspend center

`POST /platform/tenants/{{tenantId}}/suspend` · 🔒 token · permission `platform.tenant.approve`

active → suspended. Everyone in the center is signed out immediately and cannot sign in. Manual suspension: reason `manual`. The same happens automatically at the exact `plan_expires_at` (reason `plan_expired`, the owner is emailed). Emits `tenant.suspended`.

```bash
curl -X POST "$BASE/api/v1/platform/tenants/$tenantId/suspend" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "status": "suspended",
  "plan_code": "trial",
  "plan_expires_at": null,
  "phone": "+8801711223344",
  "email": null,
  "created_at": "2026-11-06T06:00:00Z",
  "usage": {
    "branches": 1,
    "feature_flags": {}
  }
}
```

**Errors:** 422 INVALID_TRANSITION (not active)

### Reactivate center

`POST /platform/tenants/{{tenantId}}/reactivate` · 🔒 token · permission `platform.tenant.approve`

suspended → active. Refused with `PLAN_EXPIRED` while the plan end date is in the past — set a new end date first (`PUT …/plan`, which also reactivates a plan-expired center). Emits `tenant.reactivated`.

```bash
curl -X POST "$BASE/api/v1/platform/tenants/$tenantId/reactivate" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "status": "active",
  "plan_code": "trial",
  "plan_expires_at": null,
  "phone": "+8801711223344",
  "email": null,
  "created_at": "2026-11-06T06:00:00Z",
  "usage": {
    "branches": 1,
    "feature_flags": {}
  }
}
```

**Errors:** 422 INVALID_TRANSITION (not suspended) · 422 PLAN_EXPIRED (extend the plan first)

### Payments (platform)

`GET /platform/payments?status=succeeded&limit=15` · 🔒 token · permission `platform.tenant.read`

Every plan payment of every center, newest first, paged (`page`, `limit` ≤ 100). Filters: `status`, `purpose` (signup | renewal | change), `plan`, `provider`, `q` (center name), `from` / `to` (YYYY-MM-DD, Dhaka days). `summary` totals the filtered rows (`count`, `paid_bdt` = succeeded only).

```bash
curl -X GET "$BASE/api/v1/platform/payments?status=succeeded&limit=15" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "at": "2026-12-10T10:00:00Z",
      "amount_bdt": 3000,
      "plan_code": "premium",
      "status": "succeeded",
      "provider": "sslcommerz",
      "purpose": "renewal",
      "center_id": "uuid",
      "center": "Smart Demo Academy"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 15,
    "total": 4,
    "has_more": false
  },
  "summary": {
    "count": 4,
    "paid_bdt": 8000
  }
}
```

### Renewals (platform)

`GET /platform/renewals?window=30` · 🔒 token · permission `platform.tenant.read`

Centers by plan end, paged. `window`: 7 | 30 | 60 | 90 (active centers whose plan ends within that many days, soonest first), `grace` (ended, still working during the grace period) or `lapsed` (suspended because the plan ended). Filters: `plan`, `q`. `counts` gives the size of every window for the tabs.

```bash
curl -X GET "$BASE/api/v1/platform/renewals?window=30" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Home Tutor Rafiq",
      "slug": "home-tutor-rafiq",
      "status": "active",
      "plan_code": "trial",
      "plan_name": "Free trial",
      "price_bdt": 0,
      "plan_expires_at": "2026-12-22T12:46:57Z",
      "phone": "+8801700000024",
      "email": "owner@example.test",
      "days_left": 8
    }
  ],
  "meta": {
    "page": 1,
    "limit": 15,
    "total": 11,
    "has_more": false
  },
  "counts": {
    "d7": 0,
    "d30": 11,
    "d60": 12,
    "d90": 12,
    "grace": 0,
    "lapsed": 1
  }
}
```

### Usage by center (platform)

`GET /platform/usage?limit=10` · 🔒 token · permission `platform.tenant.read`

Per-center usage, paged by center name (counted only for the centers on the page). Filters: `status`, `plan`, `q`. `attendance_rate` is the last 30 days in percent, null with no marks.

```bash
curl -X GET "$BASE/api/v1/platform/usage?limit=10" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Bright Future",
      "slug": "bright-future",
      "status": "active",
      "plan_code": "basic",
      "plan_name": "Basic",
      "max_students": 100,
      "students": 42,
      "teachers": 5,
      "batches": 6,
      "classes_30d": 80,
      "attendance_rate": 91
    }
  ],
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 13,
    "has_more": true
  }
}
```

### Platform settings

`GET /platform/settings` · 🔒 token · permission `platform.tenant.read`

Platform-wide settings. Today: `plan_grace_days` — days a center keeps working after its plan end date before it is suspended (default 3).

```bash
curl -X GET "$BASE/api/v1/platform/settings" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "plan_grace_days": 3
}
```

### Change platform settings

`PUT /platform/settings` · 🔒 token · permission `platform.tenant.update`

`plan_grace_days`: whole number 0–60 (0 = suspend at the exact end moment). When the plan ends and grace is above 0, the owner is emailed ONCE (`tenant.plan_grace`); the suspension happens after the grace days with reason `plan_expired`.

```bash
curl -X PUT "$BASE/api/v1/platform/settings" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"plan_grace_days":3}'
```

**Body**
```json
{
  "plan_grace_days": 3
}
```

**Response 200**
```json
{
  "plan_grace_days": 3
}
```

**Errors:** 400 VALIDATION_ERROR

### Plans (platform)

`GET /platform/plans` · 🔒 token · permission `platform.plan.read`

Every plan including hidden ones, with how many centers are on each (`centers`) — the platform team's plan catalog.

```bash
curl -X GET "$BASE/api/v1/platform/plans" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "code": "basic",
      "name": "Basic",
      "price_bdt": 500,
      "period_days": 30,
      "limits": {
        "max_active_students": 100
      },
      "features": [
        "portal_logins"
      ],
      "is_active": true,
      "sort_order": 20,
      "centers": 12
    }
  ]
}
```

### Add a plan

`POST /platform/plans` · 🔒 token · permission `platform.plan.create`

Code: 2–30 chars, lowercase letters, digits, `-` `_`, starting with a letter (cannot be changed later). `limits` entries that are `null` or missing mean no limit. `features` come from the fixed list of abilities. `is_active: false` hides the plan from sign-up. Appears in `GET /plans` at once.

```bash
curl -X POST "$BASE/api/v1/platform/plans" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"code":"gold","name":"Gold","name_bn":"গোল্ড","description":"Between Standard and Premium","description_bn":null,"price_bdt":2200,"period_days":30,"limits":{"max_active_students":800,"max_teachers":40,"max_active_batches":60,"max_branches":5,"max_import_rows":8000},"features":["portal_logins","export_csv"],"is_active":true,"sort_order":35}'
```

**Body**
```json
{
  "code": "gold",
  "name": "Gold",
  "name_bn": "গোল্ড",
  "description": "Between Standard and Premium",
  "description_bn": null,
  "price_bdt": 2200,
  "period_days": 30,
  "limits": {
    "max_active_students": 800,
    "max_teachers": 40,
    "max_active_batches": 60,
    "max_branches": 5,
    "max_import_rows": 8000
  },
  "features": [
    "portal_logins",
    "export_csv"
  ],
  "is_active": true,
  "sort_order": 35
}
```

**Response 201**
```json
{
  "code": "gold",
  "name": "Gold",
  "price_bdt": 2200
}
```

**Errors:** 409 PLAN_EXISTS · 400 VALIDATION_ERROR

### Change a plan

`PUT /platform/plans/gold` · 🔒 token · permission `platform.plan.update`

Replaces every editable field. The change applies to **every center on this plan immediately** (a lower number does not delete anything, it only stops adding more). A hidden plan stays valid for the centers that have it and can still be assigned by the platform team.

```bash
curl -X PUT "$BASE/api/v1/platform/plans/gold" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Gold","name_bn":"গোল্ড","description":"Between Standard and Premium","description_bn":null,"price_bdt":2200,"period_days":30,"limits":{"max_active_students":800,"max_teachers":40,"max_active_batches":60,"max_branches":5,"max_import_rows":8000},"features":["portal_logins","export_csv"],"is_active":true,"sort_order":35}'
```

**Body**
```json
{
  "name": "Gold",
  "name_bn": "গোল্ড",
  "description": "Between Standard and Premium",
  "description_bn": null,
  "price_bdt": 2200,
  "period_days": 30,
  "limits": {
    "max_active_students": 800,
    "max_teachers": 40,
    "max_active_batches": 60,
    "max_branches": 5,
    "max_import_rows": 8000
  },
  "features": [
    "portal_logins",
    "export_csv"
  ],
  "is_active": true,
  "sort_order": 35
}
```

**Response 200**
```json
{
  "code": "gold",
  "price_bdt": 2200
}
```

**Errors:** 404 NOT_FOUND · 400 VALIDATION_ERROR

### Delete a plan

`DELETE /platform/plans/gold` · 🔒 token · permission `platform.plan.update`

Only a plan no center uses. Otherwise hide it (`is_active: false`).

```bash
curl -X DELETE "$BASE/api/v1/platform/plans/gold" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 409 PLAN_IN_USE · 404 NOT_FOUND

### Assign plan

`PUT /platform/tenants/{{tenantId}}/plan` · 🔒 token · permission `platform.tenant.update`

Plans: trial | basic | standard | premium. `plan_expires_at` is an exact date-time; the center is suspended automatically at that moment (checked every 15 seconds; the owner gets one reminder 3 days before). Omit it for no end date. If the center was suspended BECAUSE its plan ended and the new end is in the future (or omitted), it is reactivated automatically; a center suspended by hand stays suspended. Emits `tenant.plan_changed`.

```bash
curl -X PUT "$BASE/api/v1/platform/tenants/$tenantId/plan" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"plan_code":"standard","plan_expires_at":"2027-06-30T00:00:00Z"}'
```

**Body**
```json
{
  "plan_code": "standard",
  "plan_expires_at": "2027-06-30T00:00:00Z"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Sunrise Academy",
  "slug": "sunrise-academy",
  "tenant_type": "coaching_center",
  "status": "pending",
  "plan_code": "standard",
  "plan_expires_at": "2027-06-30T00:00:00.000Z",
  "phone": "+8801711223344",
  "email": null,
  "created_at": "2026-11-06T06:00:00Z",
  "usage": {
    "branches": 1,
    "feature_flags": {}
  }
}
```

**Errors:** 422 INVALID_PLAN

### List platform staff

`GET /auth/platform/users` · 🔒 token · permission `platform.user.read`

Platform team accounts only (never center users). Paged.

```bash
curl -X GET "$BASE/api/v1/auth/platform/users" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "user_type": "platform",
      "display_name": "Platform Admin",
      "phone": null,
      "email": "admin@smartcoaching.local",
      "status": "active",
      "last_login_at": "2026-11-06T06:00:00Z",
      "created_at": "2026-11-05T10:00:00Z",
      "roles": [
        "super_admin"
      ]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Invite platform staff

`POST /auth/platform/users` · 🔒 token · permission `platform.user.create`

Role: `platform_admin` or `support` (support is read-only). Sends an invite code; the person sets their own password via **Accept invite**. You cannot grant more than you hold.

```bash
curl -X POST "$BASE/api/v1/auth/platform/users" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"display_name":"Support Agent","email":"agent@smartcoaching.local","role":"support"}'
```

**Body**
```json
{
  "display_name": "Support Agent",
  "email": "agent@smartcoaching.local",
  "role": "support"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "user_type": "platform",
  "display_name": "Support Agent",
  "email": "agent@smartcoaching.local",
  "status": "invited",
  "roles": [
    "support"
  ]
}
```

**Errors:** 409 USER_EXISTS · 403 FORBIDDEN / PRIVILEGE_ESCALATION · 422 VALIDATION_ERROR

## 9d. Scheduling (weekly rules, classes, calendar)

### Weekly rules of a batch

`GET /batches/{{batchId}}/schedule-rules` · 🔒 token · permission `schedule.session.read`

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/schedule-rules" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "weekday": 2,
      "start_time": "16:00",
      "end_time": "17:00",
      "teacher_name": "Mr Karim",
      "classroom_name": "Room 1",
      "subject_name": "Maths",
      "valid_from": "2026-12-01",
      "valid_to": null
    }
  ]
}
```

### Add a weekly class

`POST /batches/{{batchId}}/schedule-rules` · 🔒 token · permission `schedule.session.create`

`weekday` 0 = Sunday … 6 = Saturday; times are `HH:MM` in the center's time zone (Asia/Dhaka). `valid_from` defaults to today (or the batch start if later). The subject must be one the batch teaches; the room must be in the batch's branch. Refuses (409 `SCHEDULE_CONFLICT`) a rule that shares a teacher, a room or the batch with another weekly class at an overlapping time and validity.

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/schedule-rules" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"weekday":2,"start_time":"16:00","end_time":"17:00","teacher_id":"{{teacherId}}","classroom_id":"uuid","subject_id":"uuid","valid_from":"2026-12-01"}'
```

**Body**
```json
{
  "weekday": 2,
  "start_time": "16:00",
  "end_time": "17:00",
  "teacher_id": "{{teacherId}}",
  "classroom_id": "uuid",
  "subject_id": "uuid",
  "valid_from": "2026-12-01"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "weekday": 2,
  "start_time": "16:00",
  "end_time": "17:00"
}
```

**Errors:** 409 SCHEDULE_CONFLICT · 422 VALIDATION_ERROR · 422 BATCH_CLOSED

### Change a weekly class

`PATCH /schedule-rules/{{ruleId}}` · 🔒 token · permission `schedule.session.update`

Only affects classes generated afterwards; existing dated classes keep their values (change those one by one).

```bash
curl -X PATCH "$BASE/api/v1/schedule-rules/$ruleId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"start_time":"16:30","end_time":"17:30"}'
```

**Body**
```json
{
  "start_time": "16:30",
  "end_time": "17:30"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "start_time": "16:30"
}
```

**Errors:** 409 SCHEDULE_CONFLICT

### Stop a weekly class

`DELETE /schedule-rules/{{ruleId}}` · 🔒 token · permission `schedule.session.delete`

Stops the rule. Add `?remove_future=true` to also delete its upcoming classes that are still only scheduled; classes already held or cancelled stay.

```bash
curl -X DELETE "$BASE/api/v1/schedule-rules/$ruleId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "removed_sessions": 3
}
```

### Generate classes from the weekly rules

`POST /batches/{{batchId}}/schedule/generate` · 🔒 token · permission `schedule.session.create`

A weekly class with no teacher of its own is taken by the batch’s main teacher (People panel); upcoming classes made earlier without a teacher get that teacher too. Creates the dated classes of a period (default: today + 28 days, at most 180 days) in the center's time zone. Skips holidays (center-wide or of the batch's branch) and closed weekdays, respects the batch start/end dates and each rule's validity. **Idempotent:** running it again creates nothing that exists — also not a class that was cancelled or moved. Classes that would double-book a teacher or room are reported in `conflicts` while the others are created.

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/schedule/generate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"from":"2026-12-01","to":"2026-12-31"}'
```

**Body**
```json
{
  "from": "2026-12-01",
  "to": "2026-12-31"
}
```

**Response 200**
```json
{
  "from": "2026-12-01",
  "to": "2026-12-31",
  "created": 3,
  "already_there": 0,
  "skipped_holidays": [
    {
      "date": "2026-12-16",
      "title": "Victory Day"
    }
  ],
  "skipped_closed_days": [
    "2026-12-04"
  ],
  "conflicts": [
    {
      "date": "2026-12-08",
      "rule_id": "uuid",
      "message": "Teacher busy with Batch B2 16:00–17:00"
    }
  ]
}
```

**Errors:** 422 NO_SCHEDULE_RULES · 422 BATCH_CLOSED · 422 VALIDATION_ERROR

### Check for conflicts before saving

`POST /schedule/check-conflicts` · 🔒 token · permission `schedule.session.read`

Tells what would collide (teacher / room, with the other batch and time) without saving, plus a **warning** (not a block) for how many students of the batch would be in two classes at once. `exclude_session_id` lets an edited class ignore itself.

```bash
curl -X POST "$BASE/api/v1/schedule/check-conflicts" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"batch_id":"{{batchId}}","date":"2026-12-01","start_time":"16:30","end_time":"17:30","teacher_id":"{{teacherId}}","classroom_id":"uuid"}'
```

**Body**
```json
{
  "batch_id": "{{batchId}}",
  "date": "2026-12-01",
  "start_time": "16:30",
  "end_time": "17:30",
  "teacher_id": "{{teacherId}}",
  "classroom_id": "uuid"
}
```

**Response 200**
```json
{
  "ok": false,
  "conflicts": [
    {
      "kind": "teacher",
      "session_id": "uuid",
      "batch_name": "Class 9 Maths",
      "date": "2026-12-01",
      "start_time": "16:00",
      "end_time": "17:00"
    }
  ],
  "warnings": {
    "students_in_two_classes": 1
  }
}
```

### Calendar (day / week / month)

`GET /calendar?view=week&date=2026-12-01` · 🔒 token · permission `schedule.session.read`

`view=day|week|month` (+ `date`, default today). The week runs Saturday to Friday. Returns the classes of the period, the holidays and the closed weekdays. Filters: `batch_id`, `teacher_id`, `classroom_id`, `branch_id`, `status`. **Data scope:** a teacher sees only their own classes (as the class's teacher or substitute), a guardian/student only the batches their children are approved in, branch-limited staff only their branches.

```bash
curl -X GET "$BASE/api/v1/calendar?view=week&date=2026-12-01" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "view": "week",
  "from": "2026-11-28",
  "to": "2026-12-04",
  "sessions": [
    {
      "id": "uuid",
      "batch_id": "uuid",
      "batch_name": "Class 9 Maths",
      "subject_name": "Maths",
      "teacher_name": "Mr Karim",
      "substitute_name": null,
      "effective_teacher_name": "Mr Karim",
      "classroom_name": "Room 1",
      "mode": "offline",
      "status": "scheduled",
      "date": "2026-12-01",
      "start_time": "16:00",
      "end_time": "17:00",
      "starts_at": "2026-12-01T10:00:00.000Z",
      "students": 24
    }
  ],
  "holidays": [],
  "closed_weekdays": [
    5
  ]
}
```

### My schedule

`GET /me/schedule` · 🔒 token · permission `schedule.session.read`

For teacher, student and guardian accounts (403 for staff): their own classes, default today + 7 days (`from`, `to`; at most 93 days). Add `limit` (up to 100) and `page` to page the result: the answer then carries `meta: { page, limit, has_more }`; without `limit` the whole period comes back (as before).

```bash
curl -X GET "$BASE/api/v1/me/schedule" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "batch_id": "uuid",
      "batch_name": "Class 9 Maths",
      "subject_name": "Maths",
      "teacher_name": "Mr Karim",
      "substitute_name": null,
      "effective_teacher_name": "Mr Karim",
      "classroom_name": "Room 1",
      "mode": "offline",
      "status": "scheduled",
      "date": "2026-12-01",
      "start_time": "16:00",
      "end_time": "17:00",
      "starts_at": "2026-12-01T10:00:00.000Z",
      "students": 24
    }
  ],
  "from": "2026-12-01",
  "to": "2026-12-07"
}
```

**Errors:** 403 FORBIDDEN

### List classes

`GET /sessions?from=2026-12-01&to=2026-12-31&batch_id={{batchId}}` · 🔒 token · permission `schedule.session.read`

Dates are local (Asia/Dhaka) calendar days. Same filters and data scope as the calendar.

```bash
curl -X GET "$BASE/api/v1/sessions?from=2026-12-01&to=2026-12-31&batch_id={{batchId}}" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "batch_id": "uuid",
      "batch_name": "Class 9 Maths",
      "subject_name": "Maths",
      "teacher_name": "Mr Karim",
      "substitute_name": null,
      "effective_teacher_name": "Mr Karim",
      "classroom_name": "Room 1",
      "mode": "offline",
      "status": "scheduled",
      "date": "2026-12-01",
      "start_time": "16:00",
      "end_time": "17:00",
      "starts_at": "2026-12-01T10:00:00.000Z",
      "students": 24
    }
  ]
}
```

### Add a one-time class

`POST /sessions` · 🔒 token · permission `schedule.session.create`

An extra, makeup or test class. Conflict-checked (teacher and room); a race between two requests is decided by the database (exclusion constraint) — one wins, the other gets `409 SCHEDULE_CONFLICT`.

```bash
curl -X POST "$BASE/api/v1/sessions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"batch_id":"{{batchId}}","date":"2026-12-01","start_time":"16:00","end_time":"17:00","teacher_id":"{{teacherId}}","classroom_id":"uuid","mode":"offline"}'
```

**Body**
```json
{
  "batch_id": "{{batchId}}",
  "date": "2026-12-01",
  "start_time": "16:00",
  "end_time": "17:00",
  "teacher_id": "{{teacherId}}",
  "classroom_id": "uuid",
  "mode": "offline"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "scheduled"
}
```

**Errors:** 409 SCHEDULE_CONFLICT · 422 BATCH_CLOSED

### Get a class

`GET /sessions/{{sessionId}}` · 🔒 token · permission `schedule.session.read`

```bash
curl -X GET "$BASE/api/v1/sessions/$sessionId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "batch_id": "uuid",
  "batch_name": "Class 9 Maths",
  "subject_name": "Maths",
  "teacher_name": "Mr Karim",
  "substitute_name": null,
  "effective_teacher_name": "Mr Karim",
  "classroom_name": "Room 1",
  "mode": "offline",
  "status": "scheduled",
  "date": "2026-12-01",
  "start_time": "16:00",
  "end_time": "17:00",
  "starts_at": "2026-12-01T10:00:00.000Z",
  "students": 24
}
```

**Errors:** 404 NOT_FOUND

### Edit a class

`PATCH /sessions/{{sessionId}}` · 🔒 token · permission `schedule.session.update`

Only a scheduled class: date, times, subject, teacher, room, mode, online link. Conflict-checked.

```bash
curl -X PATCH "$BASE/api/v1/sessions/$sessionId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"start_time":"16:30","end_time":"17:30","mode":"online","online_link":"https://meet.example.com/abc"}'
```

**Body**
```json
{
  "start_time": "16:30",
  "end_time": "17:30",
  "mode": "online",
  "online_link": "https://meet.example.com/abc"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "start_time": "16:30"
}
```

**Errors:** 409 SCHEDULE_CONFLICT · 422 SESSION_NOT_SCHEDULED

### Cancel a class

`POST /sessions/{{sessionId}}/cancel` · 🔒 token · permission `schedule.session.update`

Frees the teacher and room at once. Emits `session.cancelled` and **emails** the enrolled students, their guardians and the teacher (see "Email notices" in the scheduling notes).

```bash
curl -X POST "$BASE/api/v1/sessions/$sessionId/cancel" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Teacher ill"}'
```

**Body**
```json
{
  "reason": "Teacher ill"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "cancelled"
}
```

**Errors:** 422 SESSION_NOT_SCHEDULED

### Reschedule a class

`POST /sessions/{{sessionId}}/reschedule` · 🔒 token · permission `schedule.session.update`

Keeps the old class (status `rescheduled`, `rescheduled_to_session_id` points to the new one) and returns the NEW scheduled class. Conflict-checked; a refused move changes nothing. Emits `session.rescheduled` and emails students, guardians and the teachers (old and new time).

```bash
curl -X POST "$BASE/api/v1/sessions/$sessionId/reschedule" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-02","start_time":"18:00","end_time":"19:00"}'
```

**Body**
```json
{
  "date": "2026-12-02",
  "start_time": "18:00",
  "end_time": "19:00"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "scheduled",
  "date": "2026-12-02"
}
```

**Errors:** 409 SCHEDULE_CONFLICT · 422 SESSION_NOT_SCHEDULED

### Substitute suggestions

`GET /sessions/{{sessionId}}/substitute-suggestions` · 🔒 token · permission `schedule.session.update`

Active teachers who are FREE at that time (never the class's own teacher), ranked: teaches the subject first, then inside their weekly availability (`available: null` = no availability set).

```bash
curl -X GET "$BASE/api/v1/sessions/$sessionId/substitute-suggestions" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Dr Salam",
      "teacher_code": "TCH-003",
      "teaches_subject": true,
      "available": true
    }
  ]
}
```

### Set or remove a substitute

`POST /sessions/{{sessionId}}/substitute` · 🔒 token · permission `schedule.session.update`

`teacher_id: null` returns the class to its own teacher (refused if that teacher has another class meanwhile). The substitute must be free. Emits `session.substituted` and emails students and guardians (new teacher), the substitute and the original teacher.

```bash
curl -X POST "$BASE/api/v1/sessions/$sessionId/substitute" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"teacher_id":"{{teacherId}}","reason":"Sick leave"}'
```

**Body**
```json
{
  "teacher_id": "{{teacherId}}",
  "reason": "Sick leave"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "substitute_name": "Dr Salam",
  "effective_teacher_name": "Dr Salam"
}
```

**Errors:** 409 SCHEDULE_CONFLICT · 422 VALIDATION_ERROR

### Complete a class

`POST /sessions/{{sessionId}}/complete` · 🔒 token · permission `schedule.session.read (+ own class, or schedule.session.update)`

Records what happened: actual times (default: the planned ones), topic, remarks, an announcement for students. Not before the class started. A teacher may complete only their own classes (as teacher or substitute); staff with `schedule.session.update` any. Emits `session.completed`; if an `announcement` was written it is **emailed** to the students and guardians of the batch.

```bash
curl -X POST "$BASE/api/v1/sessions/$sessionId/complete" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"topic_covered":"Quadratic equations","teacher_remarks":"Good pace","announcement":"Test next week","actual_start":"2026-12-01T10:05:00Z","actual_end":"2026-12-01T11:00:00Z"}'
```

**Body**
```json
{
  "topic_covered": "Quadratic equations",
  "teacher_remarks": "Good pace",
  "announcement": "Test next week",
  "actual_start": "2026-12-01T10:05:00Z",
  "actual_end": "2026-12-01T11:00:00Z"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "completed"
}
```

**Errors:** 422 SESSION_NOT_STARTED · 422 SESSION_NOT_SCHEDULED · 403 FORBIDDEN

## 9e. Attendance (students, QR cards, corrections, reports, teachers)

### Roster of a class

`GET /sessions/{{sessionId}}/attendance` · 🔒 token · permission `attendance.record.read`

The enrolled, active students of the class's batch with their mark (`status` null = not marked yet), plus counts and the editing `window` (`not_open_yet`: opens 30 minutes before the class; `locked`: closed after `attendance.rules.lock_after_hours`). Teachers only see their own / their batch's classes (404 otherwise).

```bash
curl -X GET "$BASE/api/v1/sessions/$sessionId/attendance" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "session": {
    "id": "uuid",
    "batch_name": "Class 9 Maths",
    "date": "2026-12-01",
    "start_time": "16:00",
    "end_time": "17:00",
    "status": "scheduled"
  },
  "window": {
    "locked": false,
    "not_open_yet": false
  },
  "late_after_minutes": 10,
  "counts": {
    "total": 3,
    "marked": 1,
    "present": 1,
    "late": 0,
    "absent": 0,
    "excused": 0,
    "left_early": 0
  },
  "students": [
    {
      "id": "uuid",
      "name": "Anika",
      "student_code": "STU-0001",
      "status": "present",
      "method": "qr",
      "arrived_at": "2026-12-01T10:02:00Z",
      "absence_reason": null
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Mark attendance (bulk)

`PUT /sessions/{{sessionId}}/attendance` · 🔒 token · permission `attendance.record.create`

`marks` set students one by one (status: present | late | absent | excused | left_early; `absence_reason` only for absent / excused); `rest` gives every enrolled student who is not mentioned and has no mark yet that status ("everyone else present"). All or nothing. A *new* absence emails the student and guardians (if the center has absence notices and email on, and the class ended less than 24 h ago). Returns the roster.

```bash
curl -X PUT "$BASE/api/v1/sessions/$sessionId/attendance" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"marks":[{"student_id":"{{studentId}}","status":"absent","absence_reason":"Fever"}],"rest":"present"}'
```

**Body**
```json
{
  "marks": [
    {
      "student_id": "{{studentId}}",
      "status": "absent",
      "absence_reason": "Fever"
    }
  ],
  "rest": "present"
}
```

**Response 200**
```json
{
  "counts": {
    "total": 3,
    "marked": 3,
    "present": 2,
    "absent": 1
  },
  "students": [
    "…"
  ]
}
```

**Errors:** 403 ATTENDANCE_LOCKED · 422 SESSION_NOT_STARTED · 422 SESSION_NOT_SCHEDULED · 422 NOT_ENROLLED · 422 VALIDATION_ERROR · 404 NOT_FOUND

### Student ID card (QR)

`GET /students/{{studentId}}/id-card` · 🔒 token · permission `students.student.read`

Card data for printing: name, ID, class, center, the QR payload `SC:<token>` and the QR as an SVG string. Replace a lost card with `POST /students/{id}/qr-token` (the old QR stops working).

```bash
curl -X GET "$BASE/api/v1/students/$studentId/id-card" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "name": "Anika",
  "student_code": "STU-0001",
  "class_name": "Class 9",
  "center_name": "Sunrise Academy",
  "qr_payload": "SC:0123456789abcdef0123456789abcdef",
  "qr_svg": "<svg …/>"
}
```

**Errors:** 404 NOT_FOUND

### Scan a QR card

`POST /attendance/scan` · 🔒 token · permission `attendance.record.create`

Marks the student present (late after `late_after_minutes`) in the class that is on now for them (method `qr`). A second scan changes nothing (`duplicate: true`). If two classes overlap, 409 lists them: send again with `session_id`. Teachers only affect their own classes.

```bash
curl -X POST "$BASE/api/v1/attendance/scan" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"token":"SC:0123456789abcdef0123456789abcdef","session_id":"uuid (optional)"}'
```

**Body**
```json
{
  "token": "SC:0123456789abcdef0123456789abcdef",
  "session_id": "uuid (optional)"
}
```

**Response 200**
```json
{
  "duplicate": false,
  "status": "present",
  "student": {
    "id": "uuid",
    "name": "Anika",
    "student_code": "STU-0001"
  },
  "class": {
    "session_id": "uuid",
    "batch_name": "Class 9 Maths"
  }
}
```

**Errors:** 404 INVALID_QR (unknown, replaced, or another center) · 404 NO_CLASS_NOW · 409 AMBIGUOUS_CLASS · 422 STUDENT_NOT_ACTIVE · 422 NOT_ENROLLED

### List correction requests

`GET /attendance/corrections?status=pending` · 🔒 token · permission `attendance.record.read`

Managers (`attendance.record.update`) see all requests; everyone else only their own.

```bash
curl -X GET "$BASE/api/v1/attendance/corrections?status=pending" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "session_id": "uuid",
      "student_id": "uuid",
      "student_name": "Anika",
      "batch_name": "Class 9 Maths",
      "date": "2026-11-25",
      "old_status": "absent",
      "requested_status": "present",
      "reason": "Scanner was off",
      "status": "pending"
    }
  ]
}
```

### Ask for a correction

`POST /attendance/corrections` · 🔒 token · permission `attendance.record.create`

For classes whose editing window is closed. One pending request per student and class.

```bash
curl -X POST "$BASE/api/v1/attendance/corrections" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"session_id":"{{sessionId}}","student_id":"{{studentId}}","requested_status":"present","reason":"Scanner was off"}'
```

**Body**
```json
{
  "session_id": "{{sessionId}}",
  "student_id": "{{studentId}}",
  "requested_status": "present",
  "reason": "Scanner was off"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "pending",
  "old_status": "absent",
  "requested_status": "present"
}
```

**Errors:** 409 CORRECTION_PENDING · 422 NOT_ENROLLED · 422 VALIDATION_ERROR

### Approve a correction

`POST /attendance/corrections/{{correctionId}}/approve` · 🔒 token · permission `attendance.record.update`

Applies the requested status to the attendance record.

```bash
curl -X POST "$BASE/api/v1/attendance/corrections/$correctionId/approve" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"Checked with the teacher"}'
```

**Body**
```json
{
  "note": "Checked with the teacher"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "approved",
  "decision_note": "Checked with the teacher"
}
```

**Errors:** 409 CORRECTION_DECIDED · 404 NOT_FOUND · 403 FORBIDDEN

### Reject a correction

`POST /attendance/corrections/{{correctionId}}/reject` · 🔒 token · permission `attendance.record.update`

```bash
curl -X POST "$BASE/api/v1/attendance/corrections/$correctionId/reject" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"note":"Not agreed"}'
```

**Body**
```json
{
  "note": "Not agreed"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "rejected"
}
```

**Errors:** 409 CORRECTION_DECIDED · 404 NOT_FOUND

### My attendance (student / guardian)

`GET /me/attendance?from=2026-11-01&to=2026-11-30&student_id={{studentId}}&limit=10&page=1` · 🔒 token · permission `attendance.record.read`

For student and guardian accounts (403 for others): one entry per child (guardian) or the student themself, with percentage and recent records. Excused classes do not count against the percentage. The percentage covers the whole period; the `records` are paged with `limit` (up to 50) and `page` (answer carries `meta: { page, limit, total, has_more }`), and `student_id` limits the answer to one child.

```bash
curl -X GET "$BASE/api/v1/me/attendance?from=2026-11-01&to=2026-11-30&student_id={{studentId}}&limit=10&page=1" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "student": {
        "id": "uuid",
        "name": "Anika"
      },
      "summary": {
        "classes": 10,
        "attended": 8,
        "absent": 2,
        "excused": 0,
        "percent": 80
      },
      "records": [
        {
          "date": "2026-11-25",
          "start_time": "16:00",
          "batch_name": "Class 9 Maths",
          "status": "present"
        }
      ]
    }
  ]
}
```

### Report: one batch

`GET /reports/attendance/batch?batch_id={{batchId}}&from=2026-11-01&to=2026-11-30` · 🔒 token · permission `attendance.record.read (+ attendance.record.export for CSV)`

`batch_id` required. Per student counts and `percent` (attended ÷ (attended + absent); excused ignored). Add `format=csv` to download (columns: student_id, name, present, late, left_early, absent, excused, attended, percent; formula characters are defused).

```bash
curl -X GET "$BASE/api/v1/reports/attendance/batch?batch_id={{batchId}}&from=2026-11-01&to=2026-11-30" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "batch": {
    "id": "uuid",
    "code": "M-9"
  },
  "classes_held": 12,
  "data": [
    {
      "student_id": "uuid",
      "name": "Anika",
      "present": 9,
      "late": 1,
      "left_early": 0,
      "absent": 2,
      "excused": 0,
      "attended": 10,
      "percent": 83.3
    }
  ]
}
```

**Errors:** 422 VALIDATION_ERROR (batch_id missing) · 404 NOT_FOUND

### Report: low attendance

`GET /reports/attendance/low?threshold=75&min_classes=5` · 🔒 token · permission `attendance.record.read (+ attendance.record.export for CSV)`

Active students below the threshold (default from `attendance.rules`: 75 %) over at least `min_classes` classes (default 5), last 30 days unless `from`/`to` are given. Lowest first. `format=csv` available.

```bash
curl -X GET "$BASE/api/v1/reports/attendance/low?threshold=75&min_classes=5" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "threshold": 75,
  "min_classes": 5,
  "data": [
    {
      "student_id": "uuid",
      "name": "Babul",
      "classes": 8,
      "attended": 3,
      "absent": 5,
      "percent": 37.5
    }
  ]
}
```

### Report: one student

`GET /reports/attendance/student/{{studentId}}` · 🔒 token · permission `attendance.record.read (+ attendance.record.export for CSV)`

Summary and every record in the period. Guardians and students only for their own children (403 GUARDIAN_NOT_LINKED). `format=csv` available.

```bash
curl -X GET "$BASE/api/v1/reports/attendance/student/$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "student": {
    "id": "uuid",
    "name": "Anika",
    "student_code": "STU-0001"
  },
  "summary": {
    "classes": 10,
    "attended": 8,
    "absent": 2,
    "percent": 80
  },
  "records": [
    {
      "date": "2026-11-25",
      "start_time": "16:00",
      "batch_name": "Class 9 Maths",
      "subject_name": "Maths",
      "status": "present",
      "method": "qr"
    }
  ]
}
```

**Errors:** 403 GUARDIAN_NOT_LINKED · 404 NOT_FOUND

### Teacher check-in

`POST /teacher-attendance/check-in` · 🔒 token · permission `attendance.record.create`

For teacher accounts (403 for staff). Marks today present, or late if the first class of the day already started more than `late_after_minutes` ago. A second call changes nothing (`duplicate: true`).

```bash
curl -X POST "$BASE/api/v1/teacher-attendance/check-in" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "status": "present",
  "check_in": "2026-12-01T09:55:00Z",
  "duplicate": false
}
```

**Errors:** 403 FORBIDDEN

### Teacher check-out

`POST /teacher-attendance/check-out` · 🔒 token · permission `attendance.record.create`

```bash
curl -X POST "$BASE/api/v1/teacher-attendance/check-out" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "status": "present",
  "check_in": "2026-12-01T09:55:00Z",
  "check_out": "2026-12-01T13:00:00Z"
}
```

**Errors:** 422 NOT_CHECKED_IN · 403 FORBIDDEN

### Teachers of a day

`GET /teacher-attendance?date=2026-12-01` · 🔒 token · permission `teachers.teacher.read`

Every active teacher with the day's status (approved leave shows as `leave`), check-in/out times and how many classes they teach that day.

```bash
curl -X GET "$BASE/api/v1/teacher-attendance?date=2026-12-01" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "date": "2026-12-01",
  "data": [
    {
      "teacher_id": "uuid",
      "name": "Mr Karim",
      "status": "present",
      "check_in": "2026-12-01T09:55:00Z",
      "check_out": null,
      "classes": 2
    }
  ]
}
```

### Set a teacher's day

`PUT /teachers/{{teacherId}}/attendance` · 🔒 token · permission `teachers.teacher.update`

Staff set or correct a day by hand (status present | absent | late | leave; optional check-in/out).

```bash
curl -X PUT "$BASE/api/v1/teachers/$teacherId/attendance" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-01","status":"present","check_in":"2026-12-01T03:00:00Z","check_out":"2026-12-01T09:30:00Z","note":"Full day"}'
```

**Body**
```json
{
  "date": "2026-12-01",
  "status": "present",
  "check_in": "2026-12-01T03:00:00Z",
  "check_out": "2026-12-01T09:30:00Z",
  "note": "Full day"
}
```

**Response 200**
```json
{
  "teacher_id": "uuid",
  "work_date": "2026-12-01",
  "status": "present"
}
```

**Errors:** 422 VALIDATION_ERROR (check-out before check-in) · 404 NOT_FOUND

### Teacher month

`GET /teachers/{{teacherId}}/attendance/monthly?month=2026-12` · 🔒 token · permission `teachers.teacher.read`

Counts and worked hours of one month.

```bash
curl -X GET "$BASE/api/v1/teachers/$teacherId/attendance/monthly?month=2026-12" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "month": "2026-12",
  "present": 20,
  "late": 1,
  "absent": 0,
  "leave": 2,
  "hours": 96.5,
  "days": [
    {
      "date": "2026-12-01",
      "status": "present",
      "hours": 6.5
    }
  ]
}
```

### List leave requests

`GET /teacher-leaves?status=pending&q=rina&from=2026-12-01&to=2026-12-31&page=1&limit=10` · 🔒 token · permission `attendance.record.read`

Newest first, a page at a time (limit 1–50, default 10). Managers see all; a teacher only their own history. `status` may be a comma list; `q` searches the teacher name; `from`/`to` keep requests that overlap that range. `counts` ignores the status filter so tabs can show how many are in each.

```bash
curl -X GET "$BASE/api/v1/teacher-leaves?status=pending&q=rina&from=2026-12-01&to=2026-12-31&page=1&limit=10" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "teacher_id": "uuid",
      "teacher_name": "Ms Rina",
      "from_date": "2026-12-03",
      "to_date": "2026-12-04",
      "days": 2,
      "reason": "Family event",
      "status": "pending",
      "created_at": "2026-12-01T05:00:00Z",
      "decided_at": null
    }
  ],
  "counts": {
    "pending": 1,
    "approved": 4,
    "rejected": 0
  },
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 1,
    "has_more": false
  }
}
```

### My check-in today

`GET /teacher-attendance/today` · 🔒 token · permission `attendance.record.read`

For teacher accounts: today's own record (status, check-in, check-out), so the portal can show "checked in at 09:02". Status is `leave` when an approved leave covers today.

```bash
curl -X GET "$BASE/api/v1/teacher-attendance/today" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "date": "2026-12-01",
  "status": "present",
  "check_in": "2026-12-01T03:02:00Z",
  "check_out": null
}
```

**Errors:** 403 FORBIDDEN (not a teacher account)

### Ask for leave

`POST /teacher-leaves` · 🔒 token · permission `attendance.record.create`

A teacher asks for themselves (`teacher_id` omitted); staff may file for a teacher.

```bash
curl -X POST "$BASE/api/v1/teacher-leaves" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"teacher_id":"{{teacherId}}","from_date":"2026-12-03","to_date":"2026-12-04","reason":"Family event"}'
```

**Body**
```json
{
  "teacher_id": "{{teacherId}}",
  "from_date": "2026-12-03",
  "to_date": "2026-12-04",
  "reason": "Family event"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "pending"
}
```

**Errors:** 422 VALIDATION_ERROR (end before start) · 403 FORBIDDEN

### Approve leave

`POST /teacher-leaves/{{leaveId}}/approve` · 🔒 token · permission `attendance.record.update`

Approved leave shows as `leave` on the teachers' day sheet. The teacher is told in their bell (always) and by email (when the center sends email) — event `teacher.leave.approved`.

```bash
curl -X POST "$BASE/api/v1/teacher-leaves/$leaveId/approve" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "approved"
}
```

**Errors:** 409 LEAVE_DECIDED · 404 NOT_FOUND

### Reject leave

`POST /teacher-leaves/{{leaveId}}/reject` · 🔒 token · permission `attendance.record.update`

The teacher is told in their bell and by email (event `teacher.leave.rejected`).

```bash
curl -X POST "$BASE/api/v1/teacher-leaves/$leaveId/reject" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "rejected"
}
```

**Errors:** 409 LEAVE_DECIDED · 404 NOT_FOUND

## 9f. Notifications inbox (the bell)

### My notifications

`GET /notify/notifications?unread=true&limit=20` · 🔒 token

The signed-in person's own in-app messages, newest first (any user type inside a center; platform users have none). `unread=true` only unread, `limit` 1–100 (default 20), `before=<created_at>` for the next page (`next_before`). Messages appear when a class is cancelled / moved / given a substitute, a student is marked absent or low on attendance, and for plan alerts — for people who have a login; people without one still get the email.

```bash
curl -X GET "$BASE/api/v1/notify/notifications?unread=true&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "kind": "class.cancelled",
      "title": "Class cancelled",
      "body": "Class 9 Maths on Tue 1 Dec has been cancelled.",
      "link": "https://app.example/student",
      "created_at": "2026-12-01T04:00:00Z",
      "read": false
    }
  ],
  "unread": 3,
  "next_before": null
}
```

### Unread count

`GET /notify/notifications/unread-count` · 🔒 token

Cheap number for the bell badge (the screens ask every 30 seconds).

```bash
curl -X GET "$BASE/api/v1/notify/notifications/unread-count" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "unread": 3
}
```

### Mark one as read

`POST /notify/notifications/{{notificationId}}/read` · 🔒 token

Only your own message; someone else's id answers `404 NOT_FOUND`.

```bash
curl -X POST "$BASE/api/v1/notify/notifications/$notificationId/read" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "id": "uuid",
  "read": true
}
```

**Errors:** 404 NOT_FOUND

### Mark all as read

`POST /notify/notifications/read-all` · 🔒 token

```bash
curl -X POST "$BASE/api/v1/notify/notifications/read-all" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "marked": 3
}
```

## 9g. Audit log (owner)

### List audit lines

`GET /audit-log?action=enrollment.&from=2026-12-01&to=2026-12-31&page=1&limit=20` · 🔒 token · permission `users.audit.read (owner only by default)`

The center's audit trail, newest first. Written for: enrollment decisions (approve / reject / cancel / withdraw / transfer, with `before` / `after` status), settings changes (`before` / `after` value), student and teacher deletions, attendance correction decisions, student / teacher exports, bulk changes, imports and audit exports, plus lines that arrive from Auth a moment after the action (event `audit.recorded`): role created / changed (with `before` / `after` permissions) / deleted (`users.role.*`), someone's roles changed (`users.roles.assigned`, `before` / `after` role keys), user suspended / re-activated / password reset (`users.user.*`), and sign-ins (`auth.login`, `auth.login_failed` with the reason; the "choose a center" step is not a sign-in). Never contains passwords or codes. Filters: `action` (prefix, e.g. `enrollment.`), `actor_id`, `from` / `to` (YYYY-MM-DD, Asia/Dhaka days), `page`, `limit` (max 100). Add `paging=cursor` to walk the trail newest → oldest at any depth: no total is counted, `meta` is `{ limit, has_more, next_cursor }` and `cursor=<next_cursor>` gives the next (older) page — page 500 costs the same as page 1; a bad cursor is `422 BAD_CURSOR`. Plain `page` paging stops at 10 000 rows (`422 PAGE_TOO_DEEP`). Actor names are not stored: look the ids up with `GET /auth/users?ids=…`.

```bash
curl -X GET "$BASE/api/v1/audit-log?action=enrollment.&from=2026-12-01&to=2026-12-31&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "actor_id": "uuid",
      "action": "enrollment.approved",
      "detail": {
        "enrollment_id": "uuid",
        "student_id": "uuid",
        "batch_id": "uuid",
        "before": {
          "status": "requested"
        },
        "after": {
          "status": "approved"
        },
        "note": null
      },
      "created_at": "2026-12-01T04:00:00Z"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

**Errors:** 403 FORBIDDEN · 422 VALIDATION_ERROR (bad date or actor_id)

### Export audit lines (CSV)

`GET /audit-log/export` · 🔒 token · permission `users.audit.read`

Same filters; the newest 5 000 lines as UTF-8 CSV (`time, actor_id, action, detail`). The export itself is written to the trail as `audit.export`.

```bash
curl -X GET "$BASE/api/v1/audit-log/export" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
"text/csv"
```

**Errors:** 403 FORBIDDEN

## 9h. Announcements to a batch

### Announce to a batch

`POST /batches/{{batchId}}/announcements` · 🔒 token · permission `academic.batch.update`

A message to the approved students of the batch, their guardians and the batch's teachers — one per person (a guardian of two students is told once). Delivered by Notify by email (people with an address) and in the app inbox (people with a login), as `notifications.preferences` allows. With `announcements` switched off the text is saved but nobody is told (`delivered: false`, `recipient_count: 0`). Emits `announcement.batch`; written to the audit log.

```bash
curl -X POST "$BASE/api/v1/batches/$batchId/announcements" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Exam on Friday","message":"Bring your calculator."}'
```

**Body**
```json
{
  "title": "Exam on Friday",
  "message": "Bring your calculator."
}
```

**Response 201**
```json
{
  "id": "uuid",
  "title": "Exam on Friday",
  "message": "Bring your calculator.",
  "recipient_count": 12,
  "created_at": "2026-12-01T04:00:00Z",
  "delivered": true,
  "batch_name": "Evening"
}
```

**Errors:** 400 VALIDATION_ERROR (title 2–120, message 2–2000 characters) · 404 NOT_FOUND · 403 FORBIDDEN

### Announcements of a batch

`GET /batches/{{batchId}}/announcements` · 🔒 token · permission `academic.batch.read`

The last 50 announcements sent to this batch, newest first.

```bash
curl -X GET "$BASE/api/v1/batches/$batchId/announcements" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "title": "Exam on Friday",
      "message": "Bring your calculator.",
      "recipient_count": 12,
      "created_by": "uuid",
      "created_at": "2026-12-01T04:00:00Z"
    }
  ]
}
```

## 9i. Delivery log (owner)

### Delivery log

`GET /notify/delivery-log?status=failed&kind=announcement.&from=2026-12-01&page=1&limit=20` · 🔒 token · permission `users.audit.read (owner only by default)`

Every email attempt for this center's notices (class changes, attendance, announcements, plan alerts), newest first. `status`: `sent` · `failed` (with the provider's error text; the event is retried automatically and each attempt is a row) · `skipped` (test address `example.*` / `*.test`, or email sending not set up). Recipients are stored masked (`a***@x.com`); no message body is kept. Rows older than 90 days are removed automatically (daily). Filters: `status`, `kind` (prefix, e.g. `class.`), `from` / `to` (YYYY-MM-DD, Asia/Dhaka), `page`, `limit` (max 100). `paging=cursor` + `cursor` walks the log newest → oldest without counting (`meta: { limit, has_more, next_cursor }`; `counts` only on the first page). `counts` ignores the `status` filter so the tiles stay stable. Login codes and other platform mail are not listed.

```bash
curl -X GET "$BASE/api/v1/notify/delivery-log?status=failed&kind=announcement.&from=2026-12-01&page=1&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "kind": "announcement.batch",
      "channel": "email",
      "recipient": "a***@gmail.com",
      "subject": "Exam on Friday — Evening",
      "status": "sent",
      "reason": null,
      "created_at": "2026-12-01T04:00:00Z"
    }
  ],
  "counts": {
    "sent": 10,
    "failed": 1,
    "skipped": 2
  },
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 13
  }
}
```

**Errors:** 403 FORBIDDEN · 422 VALIDATION_ERROR (bad status or date)

## 9j. Message templates (per center)

### List templates

`GET /notify/templates` · 🔒 token · permission `tenant.settings.read`

The notices a center can reword: `class.cancelled`, `class.rescheduled`, `attendance.absent`, `attendance.low`, `attendance.monthly`, `announcement.batch`. Each has its `variables` (placeholders), the `defaults` to start from (en + bn) and the center's `overrides` (null = the built-in text is used). `samples` are the values the preview uses. Other notices (login codes, plan alerts, substitute-teacher notices) keep their built-in text.

```bash
curl -X GET "$BASE/api/v1/notify/templates" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "samples": {
    "en": {
      "name": "Anika Rahman"
    },
    "bn": {
      "name": "আনিকা রহমান"
    }
  },
  "data": [
    {
      "key": "class.cancelled",
      "variables": [
        "name",
        "class",
        "when",
        "reason",
        "center"
      ],
      "defaults": {
        "en": {
          "subject": "Class cancelled: {class}, {when}",
          "headline": "A class has been cancelled",
          "message": "Dear {name}, …"
        },
        "bn": {}
      },
      "overrides": {
        "en": null,
        "bn": null
      }
    }
  ]
}
```

### Save wording

`PUT /notify/templates/{{templateKey}}/{{locale}}` · 🔒 token · permission `tenant.settings.update`

`locale` is `en` or `bn`. All three texts are required (subject ≤ 150, headline ≤ 120, message ≤ 2000 characters) and may only use the template's own `{placeholders}`; a placeholder with no value in a given notice (e.g. no reason) is left empty. New notices of that center and language use it at once; the email button and portal link stay as built.

```bash
curl -X PUT "$BASE/api/v1/notify/templates/$templateKey/$locale" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"subject":"OFF: {class} on {when}","headline":"No class today","message":"Hi {name}, {class} is off because {reason}."}'
```

**Body**
```json
{
  "subject": "OFF: {class} on {when}",
  "headline": "No class today",
  "message": "Hi {name}, {class} is off because {reason}."
}
```

**Response 200**
```json
{
  "key": "class.cancelled",
  "locale": "en",
  "subject": "OFF: {class} on {when}",
  "headline": "No class today",
  "message": "Hi {name}, …",
  "updated_at": "2026-12-01T04:00:00Z"
}
```

**Errors:** 422 VALIDATION_ERROR (empty, too long or unknown placeholder) · 404 NOT_FOUND (unknown template or language)

### Back to the standard wording

`DELETE /notify/templates/{{templateKey}}/{{locale}}` · 🔒 token · permission `tenant.settings.update`

```bash
curl -X DELETE "$BASE/api/v1/notify/templates/$templateKey/$locale" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Preview wording

`POST /notify/templates/{{templateKey}}/{{locale}}/preview` · 🔒 token · permission `tenant.settings.read`

Renders with sample values: the texts in the body if sent (`source: draft`), else the saved wording (`saved`), else the starting text (`default`). Saves nothing.

```bash
curl -X POST "$BASE/api/v1/notify/templates/$templateKey/$locale/preview" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"subject":"OFF: {class}","headline":"No class","message":"Hi {name}"}'
```

**Body**
```json
{
  "subject": "OFF: {class}",
  "headline": "No class",
  "message": "Hi {name}"
}
```

**Response 200**
```json
{
  "subject": "OFF: Class 9 Maths",
  "headline": "No class",
  "message": "Hi Anika Rahman",
  "source": "draft"
}
```

**Errors:** 422 VALIDATION_ERROR · 404 NOT_FOUND

## 10. Fee plans (billing)

### List fee plans

`GET /billing/fee-plans?page=1&limit=50` · 🔒 token · permission `fees.rule.read`

Active plans first, then by name. `rule_count` = number of special prices.

```bash
curl -X GET "$BASE/api/v1/billing/fee-plans?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Monthly tuition",
      "code": null,
      "model": "monthly",
      "amount": "1500.00",
      "billing_cycle": "monthly",
      "due_day": 10,
      "grace_days": 3,
      "late_fee_type": "flat",
      "late_fee_value": "50.00",
      "installment_template": null,
      "is_active": true,
      "rule_count": 1
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Create fee plan

`POST /billing/fee-plans` · 🔒 token · permission `fees.rule.create`

`model`: monthly, per_class, subject_monthly, batch_monthly, one_time, installment, admission, registration, exam, material, custom, free, scholarship. Money is a string. `billing_cycle` follows from the model. `late_fee_type`: none, flat, percent, per_day. An installment plan needs `installment_template` (at least two parts adding to 100, due days not decreasing).

```bash
curl -X POST "$BASE/api/v1/billing/fee-plans" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Monthly tuition","model":"monthly","amount":"1500","due_day":10,"grace_days":3,"late_fee_type":"flat","late_fee_value":"50"}'
```

**Body**
```json
{
  "name": "Monthly tuition",
  "model": "monthly",
  "amount": "1500",
  "due_day": 10,
  "grace_days": 3,
  "late_fee_type": "flat",
  "late_fee_value": "50"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Monthly tuition",
  "model": "monthly",
  "amount": "1500.00",
  "billing_cycle": "monthly",
  "rules": []
}
```

**Errors:** 400 VALIDATION_ERROR · 422 VALIDATION_ERROR (installments, late fee) · 409 FEE_PLAN_EXISTS

### Get fee plan

`GET /billing/fee-plans/{{feePlanId}}` · 🔒 token · permission `fees.rule.read`

```bash
curl -X GET "$BASE/api/v1/billing/fee-plans/$feePlanId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "name": "Monthly tuition",
  "model": "monthly",
  "amount": "1500.00",
  "rules": [
    {
      "id": "uuid",
      "batch_id": "uuid",
      "teacher_id": null,
      "subject_id": null,
      "session_id": null,
      "class_id": null,
      "branch_id": null,
      "amount": "1800.00",
      "priority": 0
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Update fee plan

`PATCH /billing/fee-plans/{{feePlanId}}` · 🔒 token · permission `fees.rule.update`

Any field of create; `is_active: false` switches it off.

```bash
curl -X PATCH "$BASE/api/v1/billing/fee-plans/$feePlanId" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"amount":"1600"}'
```

**Body**
```json
{
  "amount": "1600"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "amount": "1600.00"
}
```

**Errors:** 404 NOT_FOUND · 409 FEE_PLAN_EXISTS · 422 VALIDATION_ERROR

### Set special prices

`PUT /billing/fee-plans/{{feePlanId}}/rules` · 🔒 token · permission `fees.rule.update`

Replaces all special prices. Each needs at least one of class_id, batch_id, subject_id, teacher_id, session_id, branch_id; all given must match. Winner: highest `priority`, then the most specific (batch, teacher, subject, academic year, class, branch), then the cheaper.

```bash
curl -X PUT "$BASE/api/v1/billing/fee-plans/$feePlanId/rules" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rules":[{"class_id":"{{classId}}","amount":"1400"}]}'
```

**Body**
```json
{
  "rules": [
    {
      "class_id": "{{classId}}",
      "amount": "1400"
    }
  ]
}
```

**Response 200**
```json
{
  "id": "uuid",
  "rules": [
    {
      "id": "uuid",
      "class_id": "uuid",
      "amount": "1400.00",
      "priority": 0
    }
  ]
}
```

**Errors:** 404 NOT_FOUND · 422 VALIDATION_ERROR (no target, or the same target twice)

### Preview a price

`POST /billing/fee-plans/{{feePlanId}}/preview` · 🔒 token · permission `fees.rule.read`

Send `enrollment_id`, or class_id / batch_id / teacher_id / session_id / branch_id / subject_ids. A subject_monthly plan adds one line per subject. Discounts are not applied yet.

```bash
curl -X POST "$BASE/api/v1/billing/fee-plans/$feePlanId/preview" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"enrollment_id":"{{enrollmentId}}"}'
```

**Body**
```json
{
  "enrollment_id": "{{enrollmentId}}"
}
```

**Response 200**
```json
{
  "fee_plan_id": "uuid",
  "model": "monthly",
  "billing_cycle": "monthly",
  "currency": "BDT",
  "amount": "1800.00",
  "lines": [
    {
      "amount": "1800.00",
      "rule_id": "uuid",
      "subject_id": null
    }
  ],
  "installments": []
}
```

**Errors:** 404 NOT_FOUND · 422 VALIDATION_ERROR (enrollment not found)

### Delete fee plan

`DELETE /billing/fee-plans/{{feePlanId}}` · 🔒 token · permission `fees.rule.delete`

Soft delete; the name can be used again.

```bash
curl -X DELETE "$BASE/api/v1/billing/fee-plans/$feePlanId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND · 409 FEE_PLAN_IN_USE

## 11. Invoices and manual payments (billing)

### Put a fee plan on students

`POST /billing/fee-assignments` · 🔒 token · permission `fees.invoice.create (staff only)`

Send `batch_id` (all its approved students) or `enrollment_ids`. The price is fixed at this moment. Already assigned enrollments are left alone. With `batch_id`, students who join the batch later get the fee too.

```bash
curl -X POST "$BASE/api/v1/billing/fee-assignments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"fee_plan_id":"{{feePlanId}}","batch_id":"{{batchId}}"}'
```

**Body**
```json
{
  "fee_plan_id": "{{feePlanId}}",
  "batch_id": "{{batchId}}"
}
```

**Response 201**
```json
{
  "created": 12,
  "already_assigned": 0
}
```

**Errors:** 422 VALIDATION_ERROR

### List fee assignments

`GET /billing/fee-assignments?page=1&limit=50` · 🔒 token · permission `fees.invoice.read (staff only)`

```bash
curl -X GET "$BASE/api/v1/billing/fee-assignments?page=1&limit=50" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "student_name": "Anika Rahman",
      "student_code": "STU-2026-0001",
      "fee_plan_name": "Monthly tuition",
      "base_amount": "1500.00",
      "status": "active"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

### Stop a fee assignment

`DELETE /billing/fee-assignments/{{assignmentId}}` · 🔒 token · permission `fees.invoice.update (staff only)`

```bash
curl -X DELETE "$BASE/api/v1/billing/fee-assignments/$assignmentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Create invoices of a month

`POST /billing/invoices/generate` · 🔒 token · permission `fees.invoice.create (staff only)`

Monthly fees: one invoice per month. One-time and installment fees: one invoice ever. Per-class, custom and zero fees are skipped. Safe to repeat.

```bash
curl -X POST "$BASE/api/v1/billing/invoices/generate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"period":"2026-12"}'
```

**Body**
```json
{
  "period": "2026-12"
}
```

**Response 200**
```json
{
  "period": "2026-12",
  "created": 12,
  "already_there": 0,
  "skipped": 0
}
```

### Create a one-off invoice

`POST /billing/invoices/one-off` · 🔒 token · permission `fees.invoice.create (staff only)`

A charge outside the fee plans (exam, material, admission, registration, custom) for every student of a batch (`batch_id`) or for chosen students (`student_ids`). Repeating the same request creates nothing new.

```bash
curl -X POST "$BASE/api/v1/billing/invoices/one-off" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"kind":"exam","description":"Model test, March","amount":"150","due_date":"2026-12-20","batch_id":"uuid"}'
```

**Body**
```json
{
  "kind": "exam",
  "description": "Model test, March",
  "amount": "150",
  "due_date": "2026-12-20",
  "batch_id": "uuid"
}
```

**Response 200**
```json
{
  "created": 12,
  "already_there": 0
}
```

**Errors:** 404 STUDENT_NOT_FOUND · 422 NO_STUDENTS

### Money dashboard

`GET /billing/reports/overview` · 🔒 token · permission `fees.invoice.read (staff only)`

This month billed and received, what is still to receive and overdue, six months of billed vs received, received by way of payment, who owes for how long, the ten biggest dues. Limited to the staff member's branches.

```bash
curl -X GET "$BASE/api/v1/billing/reports/overview" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "as_of": "2026-12-10",
  "totals": {
    "invoiced_this_month": "20000.00",
    "collected_this_month": "14000.00",
    "outstanding": "6000.00",
    "overdue": "1500.00",
    "overdue_count": 2,
    "open_count": 5,
    "waiting_check": "500.00",
    "waiting_count": 1,
    "collection_rate_pct": 70
  },
  "monthly": [
    {
      "month": "2026-12",
      "invoiced": "20000.00",
      "collected": "14000.00"
    }
  ],
  "by_method": [
    {
      "method": "cash",
      "amount": "9000.00",
      "count": 12
    }
  ],
  "aging": [
    {
      "bucket": "not_due",
      "amount": "4500.00",
      "count": 3
    }
  ],
  "top_dues": [
    {
      "student_id": "uuid",
      "student_name": "Anika Rahman",
      "student_code": "STU-0001",
      "balance": "1500.00",
      "invoices": 1,
      "oldest_due": "2026-11-10",
      "days_overdue": 30
    }
  ]
}
```

### Payments received (report)

`GET /billing/reports/collections?from=2026-12-01&to=2026-12-31&limit=10&page=1&q=anika` · 🔒 token · permission `fees.payment.read (staff only)`

Every completed payment in a period (default: this month; at most about a year). Reversed and failed payments are left out. Without `limit`: the plain list (at most 5000 rows). With `limit` (max 50) + `page` + optional `q` (student name / code, or an exact payment number): a page for the screen — `{ from, to, total, count, data, meta }`; `total` is the money over every match, not just the page. To download everything use `/billing/reports/collections/export`.

```bash
curl -X GET "$BASE/api/v1/billing/reports/collections?from=2026-12-01&to=2026-12-31&limit=10&page=1&q=anika" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "from": "2026-12-01",
  "to": "2026-12-31",
  "count": 1,
  "total": "1000.00",
  "rows": [
    {
      "payment_no": "PAY-00001",
      "date": "2026-12-05",
      "student_name": "Anika Rahman",
      "student_code": "STU-0001",
      "method": "cash",
      "channel": "counter",
      "amount": "1000.00",
      "status": "completed",
      "transaction_ref": null,
      "invoices": "INV-202612-00001"
    }
  ]
}
```

**Errors:** 422 VALIDATION_FAILED

### Revenue by batch or subject (report)

`GET /billing/reports/revenue?from=2026-12-01&to=2026-12-31&by=batch` · 🔒 token · permission `fees.invoice.read (branch-scoped)`

Invoices issued in the dates (at most about a year), grouped by `by` = batch or subject: invoice count, billed, discounts, forgiven, net and paid so far. Rows carry the id only (names live in Core); id null is a one-off invoice with no batch. A subject-based invoice is split equally between its subjects.

```bash
curl -X GET "$BASE/api/v1/billing/reports/revenue?from=2026-12-01&to=2026-12-31&by=batch" \
  -H "Authorization: Bearer $TOKEN"
```

**Response undefined**
```json
{
  "from": "2026-12-01",
  "to": "2026-12-31",
  "by": "batch",
  "rows": [
    {
      "id": "uuid",
      "invoices": 12,
      "billed": "12000.00",
      "discounts": "600.00",
      "forgiven": "0.00",
      "net": "11400.00",
      "collected": "9000.00"
    }
  ]
}
```

**Errors:** 422 VALIDATION_ERROR

### Cash summary (report)

`GET /billing/reports/cash?from=2026-12-01&to=2026-12-31` · 🔒 token · permission `fees.payment.read (branch-scoped)`

Money received and given back by way (cash, bkash, nagad, rocket, bank, online) in the dates, what is left, plus the discounts and forgiven amounts of invoices issued in the same dates.

```bash
curl -X GET "$BASE/api/v1/billing/reports/cash?from=2026-12-01&to=2026-12-31" \
  -H "Authorization: Bearer $TOKEN"
```

**Response undefined**
```json
{
  "from": "2026-12-01",
  "to": "2026-12-31",
  "by_method": [
    {
      "method": "cash",
      "received": "1000.00",
      "refunded": "0.00",
      "net": "1000.00"
    }
  ],
  "totals": {
    "received": "1000.00",
    "refunded": "150.00",
    "net": "850.00",
    "discounts": "0.00",
    "forgiven": "0.00",
    "billed": "1200.00"
  }
}
```

**Errors:** 422 VALIDATION_ERROR

### Note that a report was downloaded

`POST /billing/reports/exported` · 🔒 token · permission `fees.payment.read`

The files are made in the browser; this writes the activity-log line fees.report.exported.

```bash
curl -X POST "$BASE/api/v1/billing/reports/exported" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"report":"cash","rows":4,"format":"xlsx"}'
```

**Body**
```json
{
  "report": "cash",
  "rows": 4,
  "format": "xlsx"
}
```

**Response 200**
```json
{
  "ok": true
}
```

**Errors:** 400 VALIDATION_ERROR (report: collections, dues, revenue-batch, revenue-subject, cash; format: xlsx, csv, print)

### Who owes (report)

`GET /billing/reports/dues?limit=10&page=1&q=anika` · 🔒 token · permission `fees.invoice.read (staff only)`

Every open invoice, oldest first, with the guardian phone for follow-up. Without `limit`: the plain list (at most 5000 rows). With `limit` (max 50) + `page` + optional `q` (student name / code or part of an invoice number): a page for the screen — `{ as_of, total, count, data, meta }`; `total` is the money over every match. To download everything use `/billing/reports/dues/export`.

```bash
curl -X GET "$BASE/api/v1/billing/reports/dues?limit=10&page=1&q=anika" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "as_of": "2026-12-10",
  "count": 1,
  "total": "1500.00",
  "rows": [
    {
      "invoice_no": "INV-202611-00004",
      "student_name": "Anika Rahman",
      "student_code": "STU-0001",
      "guardian_phone": "01711111111",
      "description": "Monthly tuition (2026-11)",
      "due_date": "2026-11-10",
      "total": "1500.00",
      "paid_total": "0.00",
      "balance": "1500.00",
      "days_overdue": 30
    }
  ]
}
```

### Who owes (CSV download)

`GET /billing/reports/dues/export` · 🔒 token · permission `fees.invoice.read (staff only)`

Every open invoice as UTF-8 CSV (opens in Excel). Read 1 000 rows at a time with an "after this row" cursor on the server (up to 100 000 rows), so memory and query cost stay flat. Writes `fees.report.exported` to the audit trail.

```bash
curl -X GET "$BASE/api/v1/billing/reports/dues/export" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
"text/csv"
```

### Payments received (CSV download)

`GET /billing/reports/collections/export?from=2026-12-01&to=2026-12-31` · 🔒 token · permission `fees.payment.read (staff only)`

Every completed payment of the period as UTF-8 CSV, read 1 000 rows at a time (up to 100 000). Writes `fees.report.exported` to the audit trail.

```bash
curl -X GET "$BASE/api/v1/billing/reports/collections/export?from=2026-12-01&to=2026-12-31" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
"text/csv"
```

**Errors:** 422 VALIDATION_FAILED

### One invoice (for printing)

`GET /billing/invoices/{{invoiceId}}` · 🔒 token · permission `fees.invoice.read (staff only)`

The invoice with its lines (fee, discount, late fee, waiver) and the completed payments made against it.

```bash
curl -X GET "$BASE/api/v1/billing/invoices/$invoiceId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "invoice_no": "INV-202612-00001",
  "student_name": "Anika Rahman",
  "student_code": "STU-0001",
  "issue_date": "2026-12-01",
  "due_date": "2026-12-10",
  "total": "1000.00",
  "paid_total": "300.00",
  "balance": "700.00",
  "status": "partially_paid",
  "items": [
    {
      "item_type": "fee",
      "description": "Monthly tuition (2026-12)",
      "quantity": "1.00",
      "unit_amount": "1000.00",
      "amount": "1000.00"
    }
  ],
  "payments": [
    {
      "payment_no": "PAY-00001",
      "method": "cash",
      "amount": "300.00",
      "date": "2026-12-02",
      "receipt_no": "RCT-00001"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### List invoices

`GET /billing/invoices?status=unpaid` · 🔒 token · permission `fees.invoice.read (staff only)`

Filters: `student_id`, `status` (unpaid, overdue, paid, partially_paid, void), `q` (name, student ID, invoice number).

```bash
curl -X GET "$BASE/api/v1/billing/invoices?status=unpaid" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "invoice_no": "INV-202612-00001",
      "student_name": "Anika Rahman",
      "description": "Monthly tuition (2026-12)",
      "due_date": "2026-12-10",
      "subtotal": "1500.00",
      "discount_total": "0.00",
      "late_fee_total": "0.00",
      "waiver_total": "0.00",
      "total": "1500.00",
      "paid_total": "0.00",
      "balance": "1500.00",
      "pending_total": "0.00",
      "status": "issued",
      "overdue": false
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  },
  "total_due": "1500.00"
}
```

### Ask to forgive an amount

`POST /billing/invoices/{{invoiceId}}/waiver-requests` · 🔒 token · permission `fees.invoice.update (staff only)`

Nothing changes until someone with approval rights agrees. One waiting request per invoice.

```bash
curl -X POST "$BASE/api/v1/billing/invoices/$invoiceId/waiver-requests" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"amount":"50","reason":"Family in hardship"}'
```

**Body**
```json
{
  "amount": "50",
  "reason": "Family in hardship"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "pending_approval"
}
```

**Errors:** 409 WAIVER_REQUEST_EXISTS · 422 WAIVER_EXCEEDS_DUE · 422 INVOICE_VOID

### List forgive requests

`GET /billing/waiver-requests` · 🔒 token · permission `fees.invoice.read (staff only)`

Waiting ones; `status=decided` for approved and refused ones.

```bash
curl -X GET "$BASE/api/v1/billing/waiver-requests" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "invoice_no": "INV-202612-00001",
      "student_name": "Anika Rahman",
      "amount": "50.00",
      "invoice_balance": "1000.00",
      "reason": "Family in hardship",
      "status": "pending_approval",
      "decision_note": null
    }
  ]
}
```

### Approve a forgive request

`POST /billing/waiver-requests/{{waiverRequestId}}/approve` · 🔒 token · permission `fees.payment.approve (staff only; not your own request)`

Applies the waiver (same effect as forgiving directly) and records both people.

```bash
curl -X POST "$BASE/api/v1/billing/waiver-requests/$waiverRequestId/approve" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "id": "uuid",
  "total": "950.00",
  "waiver_total": "50.00",
  "status": "issued"
}
```

**Errors:** 403 OWN_REQUEST · 404 NOT_FOUND · 409 REQUEST_DECIDED · 422 WAIVER_EXCEEDS_DUE

### Refuse a forgive request

`POST /billing/waiver-requests/{{waiverRequestId}}/reject` · 🔒 token · permission `fees.payment.approve (staff only)`

The person who asked may also withdraw their own request this way.

```bash
curl -X POST "$BASE/api/v1/billing/waiver-requests/$waiverRequestId/reject" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Not this month"}'
```

**Body**
```json
{
  "reason": "Not this month"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "rejected"
}
```

**Errors:** 404 NOT_FOUND · 409 REQUEST_DECIDED

### Cancel an invoice

`POST /billing/invoices/{{invoiceId}}/void` · 🔒 token · permission `fees.invoice.delete (staff only)`

Only while no money is recorded or waiting. The ledger gets reversing entries.

```bash
curl -X POST "$BASE/api/v1/billing/invoices/$invoiceId/void" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Wrong student"}'
```

**Body**
```json
{
  "reason": "Wrong student"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "void"
}
```

**Errors:** 404 NOT_FOUND · 409 INVOICE_HAS_PAYMENTS · 422 INVOICE_VOID

### Record a payment

`POST /billing/payments` · 🔒 token · permission `fees.payment.create (staff only)`

`method`: cash, bank_transfer, bkash, nagad, rocket; all but cash need `transaction_ref`. With `fees.payment.approve` it is accepted at once, otherwise it waits. Send `idempotency_key` to make a repeat harmless.

```bash
curl -X POST "$BASE/api/v1/billing/payments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"invoice_id":"{{invoiceId}}","amount":"500","method":"cash","idempotency_key":"counter-1"}'
```

**Body**
```json
{
  "invoice_id": "{{invoiceId}}",
  "amount": "500",
  "method": "cash",
  "idempotency_key": "counter-1"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "payment_no": "PAY-202612-00001",
  "amount": "500.00",
  "status": "completed",
  "receipt_no": "RCT-202612-00001"
}
```

**Errors:** 404 NOT_FOUND · 409 DUPLICATE_TRANSACTION · 422 PAYMENT_EXCEEDS_DUE · 422 INVOICE_NOT_PAYABLE

### One payment for several invoices

`POST /billing/payments/group` · 🔒 token · permission `fees.payment.create (staff only; accepted at once with fees.payment.approve)`

One amount for several invoices of ONE student, spread oldest due date first (or over `invoice_ids` when given). Stored as one payment per invoice, each with its own receipt, tied by `group_id`; the transaction id is used once for the whole group. More than the invoices owe: 422 PAYMENT_EXCEEDS_DUE and nothing is recorded. Same `idempotency_key` twice returns the first result.

```bash
curl -X POST "$BASE/api/v1/billing/payments/group" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"uuid","amount":"1100","method":"bkash","transaction_ref":"BK123","payer_phone":"01711111111","invoice_ids":["uuid"],"idempotency_key":"press-1"}'
```

**Body**
```json
{
  "student_id": "uuid",
  "amount": "1100",
  "method": "bkash",
  "transaction_ref": "BK123",
  "payer_phone": "01711111111",
  "invoice_ids": [
    "uuid"
  ],
  "idempotency_key": "press-1"
}
```

**Response 201**
```json
{
  "group_id": "uuid",
  "student_id": "uuid",
  "method": "bkash",
  "transaction_ref": "BK123",
  "total": "1100.00",
  "status": "completed",
  "payments": [
    {
      "id": "uuid",
      "payment_no": "PAY-00001",
      "invoice_no": "INV-202612-00001",
      "amount": "1000.00",
      "status": "completed",
      "receipt_no": "RCT-00001",
      "group_id": "uuid",
      "group_seq": 1
    }
  ]
}
```

**Errors:** 422 NO_OPEN_INVOICES · 422 INVOICE_NOT_PAYABLE · 422 PAYMENT_EXCEEDS_DUE · 409 DUPLICATE_TRANSACTION

### Combined receipt

`GET /billing/payments/groups/{{groupId}}/receipt` · 🔒 token · permission `fees.payment.read (staff only)`

One receipt page for a combined payment: every invoice it paid with each receipt number.

```bash
curl -X GET "$BASE/api/v1/billing/payments/groups/$groupId/receipt" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "group_id": "uuid",
  "student_name": "Anika Rahman",
  "student_code": "STU-0001",
  "method": "bkash",
  "transaction_ref": "BK123",
  "total": "1100.00",
  "status": "completed",
  "parts": [
    {
      "receipt_no": "RCT-00001",
      "invoice_no": "INV-202612-00001",
      "description": "Monthly tuition",
      "amount": "1000.00",
      "invoice_balance": "0.00"
    }
  ]
}
```

**Errors:** 404 NOT_FOUND

### Accept a combined payment

`POST /billing/payments/groups/{{groupId}}/verify` · 🔒 token · permission `fees.payment.approve (staff only)`

Accepts every waiting part together.

```bash
curl -X POST "$BASE/api/v1/billing/payments/groups/$groupId/verify" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "group_id": "uuid",
  "status": "completed"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_ALREADY_DECIDED

### Refuse a combined payment

`POST /billing/payments/groups/{{groupId}}/reject` · 🔒 token · permission `fees.payment.approve (staff only)`

```bash
curl -X POST "$BASE/api/v1/billing/payments/groups/$groupId/reject" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Not received"}'
```

**Body**
```json
{
  "reason": "Not received"
}
```

**Response 200**
```json
{
  "group_id": "uuid",
  "status": "failed"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_ALREADY_DECIDED

### Take a combined payment back

`POST /billing/payments/groups/{{groupId}}/reverse` · 🔒 token · permission `fees.payment.approve (staff only)`

Every accepted part is taken back at once (`mistake` or `refund`; a refund may carry `method`: cash, bkash, nagad, rocket), every invoice reopens, the ledger gets opposite entries.

```bash
curl -X POST "$BASE/api/v1/billing/payments/groups/$groupId/reverse" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"kind":"mistake","reason":"Wrong student"}'
```

**Body**
```json
{
  "kind": "mistake",
  "reason": "Wrong student"
}
```

**Response 200**
```json
{
  "group_id": "uuid",
  "status": "cancelled"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_NOT_REVERSIBLE

### List payments

`GET /billing/payments?status=pending_verification` · 🔒 token · permission `fees.payment.read (staff only)`

`status`: pending_verification, completed, failed, cancelled, refunded, or `decided` (accepted, cancelled and refunded together). More filters: `method`, `student_id`, `from` / `to` (YYYY-MM-DD, Asia/Dhaka), `q` (student name or code, or an exact payment number / transaction reference). Add `paging=cursor` (+ `cursor`) to walk newest → oldest at any depth without a total (`meta: { limit, has_more, next_cursor }`).

```bash
curl -X GET "$BASE/api/v1/billing/payments?status=pending_verification" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "student_name": "Anika Rahman",
      "invoice_no": "INV-202612-00001",
      "amount": "1500.00",
      "method": "bkash",
      "transaction_ref": "TRX123",
      "status": "pending_verification",
      "receipt_no": null
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
```

### Approve a payment

`POST /billing/payments/{{paymentId}}/verify` · 🔒 token · permission `fees.payment.approve (staff only)`

```bash
curl -X POST "$BASE/api/v1/billing/payments/$paymentId/verify" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "completed",
  "receipt_no": "RCT-202612-00002"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_ALREADY_DECIDED · 422 PAYMENT_EXCEEDS_DUE

### Reject a payment

`POST /billing/payments/{{paymentId}}/reject` · 🔒 token · permission `fees.payment.approve (staff only)`

```bash
curl -X POST "$BASE/api/v1/billing/payments/$paymentId/reject" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Not found in bKash"}'
```

**Body**
```json
{
  "reason": "Not found in bKash"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "failed"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_ALREADY_DECIDED

### Receipt

`GET /billing/payments/{{paymentId}}/receipt` · 🔒 token · permission `fees.payment.read (staff only)`

```bash
curl -X GET "$BASE/api/v1/billing/payments/$paymentId/receipt" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "receipt_no": "RCT-202612-00001",
  "status": "completed",
  "issued_at": "2026-12-08T10:00:00Z",
  "student_name": "Anika Rahman",
  "student_code": "STU-2026-0001",
  "invoice_no": "INV-202612-00001",
  "description": "Monthly tuition (2026-12)",
  "amount": "500.00",
  "method": "cash",
  "transaction_ref": null,
  "invoice_total": "1500.00",
  "invoice_balance": "1000.00"
}
```

**Errors:** 404 NOT_FOUND

### Where to pay (read)

`GET /billing/payment-accounts` · 🔒 token · permission `fees.payment.read (staff only)`

```bash
curl -X GET "$BASE/api/v1/billing/payment-accounts" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "bkash": "01711000000",
  "nagad": null,
  "rocket": null,
  "bank": null,
  "instructions": "Write the student ID"
}
```

### Where to pay (save)

`PUT /billing/payment-accounts` · 🔒 token · permission `fees.rule.update (staff only)`

Replaces all five fields.

```bash
curl -X PUT "$BASE/api/v1/billing/payment-accounts" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"bkash":"01711000000","instructions":"Write the student ID"}'
```

**Body**
```json
{
  "bkash": "01711000000",
  "instructions": "Write the student ID"
}
```

**Response 200**
```json
{
  "bkash": "01711000000",
  "nagad": null,
  "rocket": null,
  "bank": null,
  "instructions": "Write the student ID"
}
```

### My fees (student / guardian)

`GET /billing/me/fees?limit=5&invoices_page=1&payments_page=1` · 🔒 token · permission `student or guardian account`

Own invoices and payments only (a guardian: linked children), with where to pay. `students` lists the children (id, name) for the promo box. `online.available` says whether the center takes online payment; `test_mode` = sandbox account. Add `limit` (up to 50), `invoices_page` and `payments_page` to page the two lists (answer carries `invoices_meta` / `payments_meta` with `has_more`); `total_due` always covers every open invoice, not just the page.

```bash
curl -X GET "$BASE/api/v1/billing/me/fees?limit=5&invoices_page=1&payments_page=1" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "total_due": "1500.00",
  "invoices": [
    {
      "id": "uuid",
      "invoice_no": "INV-202612-00001",
      "balance": "1500.00",
      "status": "issued"
    }
  ],
  "payments": [],
  "pay_to": {
    "bkash": "01711000000"
  },
  "online": {
    "available": true,
    "test_mode": false
  }
}
```

### Report a payment (student / guardian)

`POST /billing/me/payments` · 🔒 token · permission `student or guardian account`

bank_transfer, bkash, nagad or rocket with the transaction id. Always waits for the center.

```bash
curl -X POST "$BASE/api/v1/billing/me/payments" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"invoice_id":"{{invoiceId}}","amount":"1500","method":"bkash","transaction_ref":"TRX123"}'
```

**Body**
```json
{
  "invoice_id": "{{invoiceId}}",
  "amount": "1500",
  "method": "bkash",
  "transaction_ref": "TRX123"
}
```

**Response 201**
```json
{
  "id": "uuid",
  "status": "pending_verification"
}
```

**Errors:** 404 NOT_FOUND · 409 DUPLICATE_TRANSACTION · 422 PAYMENT_EXCEEDS_DUE

### My invoice (student / guardian, for printing)

`GET /billing/me/invoices/{{invoiceId}}` · 🔒 token · permission `student / guardian account (own children only)`

Same shape as the staff invoice; anything not theirs (or cancelled) is 404.

```bash
curl -X GET "$BASE/api/v1/billing/me/invoices/$invoiceId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "invoice_no": "INV-202612-00001",
  "total": "1000.00",
  "balance": "700.00",
  "items": [],
  "payments": []
}
```

**Errors:** 404 NOT_FOUND

### My receipt (student / guardian)

`GET /billing/me/payments/{{paymentId}}/receipt` · 🔒 token · permission `student or guardian account`

```bash
curl -X GET "$BASE/api/v1/billing/me/payments/$paymentId/receipt" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "receipt_no": "RCT-202612-00001",
  "amount": "500.00"
}
```

**Errors:** 404 NOT_FOUND

## 12. Reversals, discounts, late fees, automatic billing (billing)

### Take back an accepted payment

`POST /billing/payments/{{paymentId}}/reverse` · 🔒 token · permission `fees.payment.approve (staff only)`

`kind`: mistake (it never happened; its transaction id can be used again) or refund (money given back). Without `amount` the whole payment (or what is left of it) is reversed. A refund may carry `amount` to give back only part: the payment becomes partially_refunded (refunded_total shows the sum), the invoice is due again for that amount, and the rest stays paid; repeat for more parts. A mistake is always whole and cannot follow a partial refund. The receipt stays and is marked. Money goes back by hand: `method` is cash, bkash, nagad or rocket (default: the way it came, or cash); the online gateway is not a way back. The ledger credits that account.

```bash
curl -X POST "$BASE/api/v1/billing/payments/$paymentId/reverse" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"kind":"refund","amount":"300.00","method":"bkash","reason":"Skipped a class"}'
```

**Body**
```json
{
  "kind": "refund",
  "amount": "300.00",
  "method": "bkash",
  "reason": "Skipped a class"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "status": "partially_refunded",
  "amount": "1000.00",
  "refunded_total": "300.00",
  "receipt_no": "RCT-202612-00001"
}
```

**Errors:** 404 NOT_FOUND · 409 PAYMENT_NOT_REVERSIBLE · 422 REFUND_EXCEEDS_PAID (more than is left of the payment) · 422 ONLINE_PAYMENT_REFUND_ONLY (an online payment can only be a refund)

### Forgive an amount (waiver)

`POST /billing/invoices/{{invoiceId}}/waive` · 🔒 token · permission `fees.payment.approve (staff only)`

Lowers what is still open on an invoice.

```bash
curl -X POST "$BASE/api/v1/billing/invoices/$invoiceId/waive" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"amount":"50","reason":"First late payment"}'
```

**Body**
```json
{
  "amount": "50",
  "reason": "First late payment"
}
```

**Response 200**
```json
{
  "id": "uuid",
  "total": "1000.00",
  "waiver_total": "50.00",
  "balance": "1000.00",
  "status": "issued"
}
```

**Errors:** 404 NOT_FOUND · 422 WAIVER_EXCEEDS_DUE · 422 INVOICE_VOID

### List discounts

`GET /billing/discounts` · 🔒 token · permission `fees.rule.read (staff only)`

```bash
curl -X GET "$BASE/api/v1/billing/discounts" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Merit",
      "kind": "scholarship",
      "value_type": "percent",
      "value": "10.00",
      "stackable": false,
      "valid_from": null,
      "valid_to": null,
      "students": [
        {
          "student_id": "uuid",
          "name": "Anika Rahman",
          "student_code": "STU-2026-0001"
        }
      ]
    }
  ]
}
```

### Price check for a student (staff)

`GET /billing/students/{{studentId}}/fee-preview` · 🔒 token · permission `fees.rule.read (branch-scoped)`

What the student pays for the current month if invoiced now: each active monthly or one-time fee, the discounts that would apply (the same rules the invoice run uses) and the total. Fees already billed this month are marked and left out of the total. Nothing is saved.

```bash
curl -X GET "$BASE/api/v1/billing/students/$studentId/fee-preview" \
  -H "Authorization: Bearer $TOKEN"
```

**Response undefined**
```json
{
  "student_name": "Anika Rahman",
  "month": "2026-12",
  "items": [
    {
      "fee": "Monthly tuition",
      "cycle": "monthly",
      "already_billed": false,
      "amount": "1000.00",
      "discounts": [
        {
          "name": "Eid offer",
          "amount": "100.00"
        }
      ],
      "total": "900.00"
    }
  ],
  "subtotal": "1000.00",
  "discount_total": "100.00",
  "total": "900.00"
}
```

**Errors:** 404 NOT_FOUND

### Price check (student / guardian)

`GET /billing/me/fee-preview?student_id={{studentId}}` · 🔒 token · permission `student or guardian account (own children only)`

The same price check for the family: what the next bill will be. A child that is not theirs gives 404.

```bash
curl -X GET "$BASE/api/v1/billing/me/fee-preview?student_id=$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response undefined**
```json
{
  "student_name": "Anika Rahman",
  "month": "2026-12",
  "items": [],
  "subtotal": "1000.00",
  "discount_total": "100.00",
  "total": "900.00"
}
```

**Errors:** 404 NOT_FOUND

### Enter a promo code for a student (staff)

`POST /billing/promo/redeem` · 🔒 token · permission `fees.rule.update (staff only; strict rate limit)`

Gives the student the promo discount for NEW invoices. Once per student per code; the code may be typed in any case. Checked: exists and is on, today is inside its dates, not used up (`max_uses`, counted under a lock).

```bash
curl -X POST "$BASE/api/v1/billing/promo/redeem" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"uuid","code":"EID10"}'
```

**Body**
```json
{
  "student_id": "uuid",
  "code": "EID10"
}
```

**Response 200**
```json
{
  "name": "Eid offer",
  "value_type": "percent",
  "value": "10.00",
  "valid_to": "2026-12-31",
  "student_name": "Anika Rahman"
}
```

**Errors:** 422 PROMO_INVALID · 422 PROMO_EXPIRED · 422 PROMO_NOT_STARTED · 409 PROMO_USED_UP · 409 PROMO_ALREADY_USED

### Enter a promo code (student / guardian)

`POST /billing/me/promo` · 🔒 token · permission `student or guardian account (own children only; strict rate limit)`

Same as above, by the family. A wrong code and a child that is not theirs give the same answer (PROMO_INVALID).

```bash
curl -X POST "$BASE/api/v1/billing/me/promo" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"uuid","code":"EID10"}'
```

**Body**
```json
{
  "student_id": "uuid",
  "code": "EID10"
}
```

**Response 200**
```json
{
  "name": "Eid offer",
  "value_type": "percent",
  "value": "10.00",
  "valid_to": "2026-12-31",
  "student_name": "Anika Rahman"
}
```

**Errors:** 422 PROMO_INVALID · 422 PROMO_EXPIRED · 422 PROMO_NOT_STARTED · 409 PROMO_USED_UP · 409 PROMO_ALREADY_USED

### Create a discount

`POST /billing/discounts` · 🔒 token · permission `fees.rule.create (staff only)`

`kind`: promo (needs `promo_code`, 3–20 letters/digits/hyphens, unique; optional `max_uses`; families enter it), scholarship or student (given to chosen students), sibling (automatic: same main guardian phone, every billed child after the first). Applies to tuition on invoices made afterwards. Combinable (`stackable`) discounts add up; otherwise the family gets the best.

```bash
curl -X POST "$BASE/api/v1/billing/discounts" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Merit","kind":"scholarship","value_type":"percent","value":"10","stackable":false}'
```

**Body**
```json
{
  "name": "Merit",
  "kind": "scholarship",
  "value_type": "percent",
  "value": "10",
  "stackable": false
}
```

**Response 201**
```json
{
  "id": "uuid",
  "name": "Merit",
  "students": []
}
```

**Errors:** 409 DISCOUNT_EXISTS · 422 VALIDATION_ERROR

### Stop a discount

`DELETE /billing/discounts/{{discountId}}` · 🔒 token · permission `fees.rule.delete (staff only)`

```bash
curl -X DELETE "$BASE/api/v1/billing/discounts/$discountId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Give a discount to a student

`POST /billing/discounts/{{discountId}}/students` · 🔒 token · permission `fees.rule.update (staff only)`

```bash
curl -X POST "$BASE/api/v1/billing/discounts/$discountId/students" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"student_id":"{{studentId}}"}'
```

**Body**
```json
{
  "student_id": "{{studentId}}"
}
```

**Response 200**
```json
{
  "discount_id": "uuid",
  "student_id": "uuid"
}
```

**Errors:** 404 NOT_FOUND · 422 VALIDATION_ERROR

### Take a discount away from a student

`DELETE /billing/discounts/{{discountId}}/students/{{studentId}}` · 🔒 token · permission `fees.rule.update (staff only)`

```bash
curl -X DELETE "$BASE/api/v1/billing/discounts/$discountId/students/$studentId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Fees that follow a batch

`GET /billing/batch-fees` · 🔒 token · permission `fees.invoice.read (staff only)`

Remembered when a plan is put on a batch; students who join later get the fee.

```bash
curl -X GET "$BASE/api/v1/billing/batch-fees" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "data": [
    {
      "batch_id": "uuid",
      "fee_plan_id": "uuid",
      "fee_plan_name": "Monthly tuition"
    }
  ]
}
```

### Stop a fee following a batch

`DELETE /billing/batch-fees/{{batchId}}/{{feePlanId}}` · 🔒 token · permission `fees.invoice.update (staff only)`

```bash
curl -X DELETE "$BASE/api/v1/billing/batch-fees/$batchId/$feePlanId" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Billing settings (read)

`GET /billing/settings` · 🔒 token · permission `fees.invoice.read (staff only)`

```bash
curl -X GET "$BASE/api/v1/billing/settings" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "auto_invoice": false,
  "invoice_day": 1,
  "invoice_on_join": true
}
```

### Billing settings (save)

`PUT /billing/settings` · 🔒 token · permission `fees.rule.update (staff only)`

`invoice_on_join` (default true): a student who joins a batch is invoiced at once for its one-time fees (admission, registration, one-time).

```bash
curl -X PUT "$BASE/api/v1/billing/settings" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"auto_invoice":true,"invoice_day":1,"invoice_on_join":true}'
```

**Body**
```json
{
  "auto_invoice": true,
  "invoice_day": 1,
  "invoice_on_join": true
}
```

**Response 200**
```json
{
  "auto_invoice": true,
  "invoice_day": 1,
  "invoice_on_join": true
}
```

### Run the hourly billing work now

`POST /billing/jobs/run` · 🔒 token · permission `fees.invoice.update (staff of the whole center)`

Checks unanswered online payments with SSLCommerz, late fees, one overdue message per invoice, and the month invoices when automatic billing is on. Safe to repeat.

```bash
curl -X POST "$BASE/api/v1/billing/jobs/run" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

**Body**
```json
{}
```

**Response 200**
```json
{
  "invoices_created": 0,
  "late_fees_added": 2,
  "overdue_notices": 2
}
```

**Errors:** 403 FORBIDDEN

## 13. Online payment through the center's own SSLCommerz account (billing)

### Online payment account (read)

`GET /billing/gateway` · 🔒 token · permission `fees.rule.update (staff of the whole center)`

The store password is never returned. `ipn_url` is entered in the SSLCommerz panel.

```bash
curl -X GET "$BASE/api/v1/billing/gateway" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "configured": true,
  "enabled": true,
  "mode": "sandbox",
  "store_id": "yourstore",
  "tested_at": "2026-12-08T10:00:00Z",
  "test_ok": true,
  "ipn_url": "http://localhost:4100/api/v1/billing/online-payments/callback/<centerId>/ipn"
}
```

**Errors:** 403 FORBIDDEN

### Online payment account (save and test)

`PUT /billing/gateway` · 🔒 token · permission `fees.rule.update (staff of the whole center)`

`mode`: sandbox or live. Leave `store_password` out to keep the saved one. The account is checked with SSLCommerz at once and is only switched on when the check passes.

```bash
curl -X PUT "$BASE/api/v1/billing/gateway" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"store_id":"yourstore","store_password":"secret","mode":"sandbox","enabled":true}'
```

**Body**
```json
{
  "store_id": "yourstore",
  "store_password": "secret",
  "mode": "sandbox",
  "enabled": true
}
```

**Response 200**
```json
{
  "configured": true,
  "enabled": true,
  "mode": "sandbox",
  "store_id": "yourstore",
  "connection": {
    "ok": true,
    "message": "Connected"
  }
}
```

**Errors:** 403 FORBIDDEN · 422 VALIDATION_ERROR · 502 PAYMENT_GATEWAY_UNAVAILABLE · 503 SECRET_KEY_MISSING

### Remove online payment account

`DELETE /billing/gateway` · 🔒 token · permission `fees.rule.update (staff of the whole center)`

```bash
curl -X DELETE "$BASE/api/v1/billing/gateway" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 204** (empty body)

**Errors:** 404 NOT_FOUND

### Start an online payment

`POST /billing/online-payments/initiate` · 🔒 token · permission `student or guardian account`

Send the browser to `redirect_url`. `amount` is optional (default: all that is open); 10 to 500000 taka. Strictly rate limited.

```bash
curl -X POST "$BASE/api/v1/billing/online-payments/initiate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"invoice_id":"{{invoiceId}}"}'
```

**Body**
```json
{
  "invoice_id": "{{invoiceId}}"
}
```

**Response 201**
```json
{
  "payment_id": "uuid",
  "redirect_url": "https://sandbox.sslcommerz.com/EasyCheckOut/..."
}
```

**Errors:** 404 NOT_FOUND · 422 ONLINE_PAYMENT_OFF · 422 INVOICE_NOT_PAYABLE · 422 PAYMENT_EXCEEDS_DUE · 422 ONLINE_AMOUNT_LIMIT · 502 PAYMENT_GATEWAY_UNAVAILABLE · 502 PAYMENT_GATEWAY_REFUSED

### Pay again for a sign-up (public)

`POST /tenants/{{tenantId}}/signup-payment` · 🌐 public

For a new center whose first payment failed, was cancelled or never opened: a fresh SSLCommerz page (the earlier unfinished try is closed). Only works until the first payment succeeds (then 409 NOTHING_TO_PAY). Strict rate limit.

```bash
curl -X POST "$BASE/api/v1/tenants/$tenantId/signup-payment"
```

**Response 200**
```json
{
  "redirect_url": "https://sandbox.sslcommerz.com/gwprocess/v4/gw.php?Q=PAY&SESSIONKEY=...",
  "amount_bdt": 500
}
```

**Errors:** 409 NOTHING_TO_PAY · 409 PLAN_PAYMENT_NOT_SET_UP · 502 PAYMENT_GATEWAY_UNAVAILABLE · 502 PAYMENT_GATEWAY_REFUSED

### SSLCommerz sends the browser back / notifies (public)

`POST /billing/online-payments/callback/{{tenantId}}/success` · 🌐 public

Called by SSLCommerz, form encoded. The last part is success, fail, cancel (answer: 303 to the portal with ?payment=success|failed|cancelled|checking) or ipn (answer: 200). Nothing posted is believed: billing asks SSLCommerz what happened before marking anything paid.

```bash
curl -X POST "$BASE/api/v1/billing/online-payments/callback/$tenantId/success" \
  -H "Content-Type: application/json" \
  -d '{"tran_id":"SC0A1B2C...","val_id":"..."}'
```

**Body**
```json
{
  "tran_id": "SC0A1B2C...",
  "val_id": "..."
}
```

**Response 303**
```json
{}
```

## 14. Plan payment: a center pays the platform on SSLCommerz (core)

### Plan payments (what is possible, history)

`GET /plan/payments` · 🔒 token · permission `tenant.profile.read`

`available` is false until the platform's own SSLCommerz account is set in core (PLATFORM_SSLCZ_*). `test_mode` = sandbox.

```bash
curl -X GET "$BASE/api/v1/plan/payments" \
  -H "Authorization: Bearer $TOKEN"
```

**Response 200**
```json
{
  "available": true,
  "test_mode": true,
  "data": [
    {
      "id": "uuid",
      "plan_code": "basic",
      "amount_bdt": 500,
      "status": "succeeded",
      "provider": "sslcommerz",
      "reference": "PL0A1B...",
      "created_at": "2026-12-09T10:00:00Z"
    }
  ]
}
```

### Start paying for a plan

`POST /plan/payments/initiate` · 🔒 token · permission `tenant.profile.update (center staff)`

Send the browser to `redirect_url`. `plan_code` is optional (default: the current plan). The amount is the plan price, never taken from the caller. Strictly rate limited.

```bash
curl -X POST "$BASE/api/v1/plan/payments/initiate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"plan_code":"basic"}'
```

**Body**
```json
{
  "plan_code": "basic"
}
```

**Response 201**
```json
{
  "redirect_url": "https://sandbox.sslcommerz.com/EasyCheckOut/...",
  "amount_bdt": 500,
  "plan_code": "basic"
}
```

**Errors:** 403 FORBIDDEN · 409 PLAN_PAYMENT_NOT_SET_UP · 422 INVALID_PLAN · 422 PLAN_IS_FREE · 502 PAYMENT_GATEWAY_UNAVAILABLE · 502 PAYMENT_GATEWAY_REFUSED

### SSLCommerz sends the browser back / notifies (public)

`POST /plan/payments/callback/{{tenantId}}/success` · 🌐 public

Called by SSLCommerz, form encoded. Last part: success, fail, cancel (answer: 303 to the admin panel with ?plan_payment=success|failed|cancelled|checking; for the sign-up payment of a new center: 303 to the website `/register/payment?tenant=…&result=…&code=…&ref=…`) or ipn (answer: 200). Nothing posted is believed: core asks SSLCommerz. On a confirmed payment of the right amount the plan is extended by one period from the end of what is left (or from now), and a center suspended because its plan ended is reactivated.

```bash
curl -X POST "$BASE/api/v1/plan/payments/callback/$tenantId/success" \
  -H "Content-Type: application/json" \
  -d '{"tran_id":"PL0A1B2C...","val_id":"..."}'
```

**Body**
```json
{
  "tran_id": "PL0A1B2C...",
  "val_id": "..."
}
```

**Response 303**
```json
{}
```

