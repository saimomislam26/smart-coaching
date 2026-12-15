# Implementation Notes

One short note per finished piece of work. Task IDs match `docs/06-PHASE1-TASK-PLAN.md` (`[x]` there = done).

| Note | Tasks |
|---|---|
| [M0-01 Independent services & per-service infra](M0-01-independent-services.md) | 0.1–0.4 |
| [M0-02 Plumbing inside each service (`src/lib`)](M0-02-service-lib.md) | 0.5–0.8 |
| [M0-03 Service template & startup](M0-03-service-template.md) | 0.9 |
| [M0-04 Logging (10-minute files)](M0-04-logging.md) | 0.11 |
| [M0-05 Frontend projects](M0-05-frontend-projects.md) | 0.13 |
| [M0-06 Design system & website](M0-06-design-system.md) | 0.12 |
| [M1-01 Auth: schema, RBAC seed, login & sessions](M1-01-auth-login.md) | 1.1, 1.2 |
| [M1-02 Gateway & working sign-in](M1-02-gateway-and-signin.md) | 1.6 (+ login part of 1.12/1.13) |
| [M1-03 Password reset, roles & users, sessions](M1-03-password-roles-sessions.md) | 1.3, 1.4, 1.5 |
| [M1-05 Platform admin: approve/suspend/plan + panel](M1-05-platform-admin.md) | 1.11, 1.13 |
| [M1-04 Tenant config & center registration](M1-04-tenant-and-registration.md) | 1.7, 1.8, 1.9 |
| [M1-06 Logo & banner upload (MinIO, signed links)](M1-06-file-upload.md) | 1.10 |
| [M1-07 Tenant-isolation test suite](M1-07-tenant-isolation-suite.md) | 1.14 |
| [M1-08 Auth row-level security + security tests](M1-08-auth-rls-and-security-tests.md) | 1.15 (+ hardening from 1.14) |
| [M1-09 Center screens: profile, branches, settings, users, roles + registration wizard](M1-09-center-screens.md) | 1.12 |
| [M1-10 Plans & automatic expiry, Cloudinary files, EmailJS emails, role portals](M1-10-plans-cloudinary-emailjs.md) | owner decisions after M1 |
| [M2-01 Academic structure: levels, classes, subjects, rooms, batches, starter template + screens](M2-01-academic-structure.md) | 2.1–2.6 |
| [M3-01 People & enrollment: students, guardians, teachers, enrollments, waiting list + screens](M3-01-people-enrollment.md) | 3.1, 3.2, 3.6–3.8, 3.11 (3.3, 3.5, 3.12 partly) |
| [M3-02 Guardian & teacher logins: invite, link projection, guardian portal](M3-02-guardian-teacher-logins.md) | 3.3, 3.4, 3.5 |
| [M3-03 Bulk import (CSV), bulk actions, CSV export + audit trail](M3-03-import-bulk-export.md) | 3.9, 3.10, 3.12, 3.13 |
| [M3-04 M3 leftovers: Excel upload, student/teacher photos, teacher availability screen](M3-04-leftovers.md) | 3.9 (xlsx), 3.5/3.12 gaps |
| [M3-05 Cloudinary and EmailJS live, email-first delivery](M3-05-email-cloudinary-live.md) | 1.x follow-up |
| [M3-06 One login for many centers (guardian and student), student login](M3-06-one-login-many-centers.md) | owner decision |
| [M3-07 Plan matrix: limits and included abilities (suggested prices)](M3-07-plans-limits-features.md) | owner decision |
| [M3-08 Plans managed by the platform team, owner-only plan visibility, role-based plan alerts, dummy data](M3-08-plans-admin-owner-only.md) | owner decision |
| [M4-01 Scheduling: weekly rules, generator, conflicts, one-time classes, substitute, calendar](M4-01-scheduling.md) | 4.1–4.7 (4.14–4.16 partly) |
| [M4-02 Attendance: class sheets, QR cards, corrections, teacher attendance, reports, alert jobs + emails](M4-02-attendance.md) | 4.8–4.12 (4.13–4.16 partly) |
| [M4-03 Admin panel design pass: grouped sidebar + phone drawer, banner headers, list→card on phones, "⋯" row menus](M4-03-admin-panel-design.md) | UI polish |
| [M5-01 In-app inbox: notifications table, API, bell in admin panel and portals](M5-01-inbox-bell.md) | 5.6 (5.1, 5.9 partly) |
| [M5-02 Audit log: viewer + CSV export, new audit lines for approvals, settings, deletions, corrections](M5-02-audit-log.md) | 5.7 (5.9 partly) |
| [M5-03 Notification choices (email / in-app / kinds) honored everywhere + announcements to a batch](M5-03-preferences-announcements.md) | 5.8 |
| [M5-04 Delivery log: every email attempt (sent / failed / not sent) with a viewer](M5-04-delivery-log.md) | 5.5 (logs), 5.9 partly |
| [M5-05 Message templates: per-center wording with placeholders, preview, reset](M5-05-templates.md) | 5.5 (overrides + preview), 5.9 partly |
| [M5-06 Audit lines from Auth (roles, users, sign-ins) + 90-day delivery-log clean-up](M5-06-audit-from-auth-retention.md) | 5.7, 5.9 |
| [M6-01 Billing tables + Billing's own copy of students and enrollments](M6-01-billing-schema-projections.md) | 6.1 |
| [M6-02 Fee plans, special prices, price check + Fees page; payment gateway factory](M6-02-fee-plans.md) | 6.2, 6.14 partly |
| [M6-03 Invoices, manual payments, verification, receipts, student / guardian fees](M6-03-invoices-manual-payments.md) | 6.15; 6.5, 6.7–6.9, 6.13, 6.14 partly |
| [M6-04 Reversals, discounts, late fees, automatic billing, fee messages](M6-04-reversals-discounts-latefees-notices.md) | 6.10; 6.3, 6.4, 6.11 partly |
| [M4-04 Layout fixes found by a scan, calmer design](M4-04-layout-fixes-and-calmer-design.md) | UI polish |
| [M6-08 Printable invoices](M6-08-printable-invoices.md) | billing |
| [M6-07 Forgive requests (ask, then approve)](M6-07-waiver-requests.md) | billing |
| [M9-01 Tenant isolation over every billing route](M9-01-isolation-billing.md) | billing |
| [M8-07 Accessibility checks](M8-07-accessibility.md) | admin panel, web app |
| [M8-06 Installable app and offline attendance](M8-06-pwa-offline.md) | admin panel |
| [M8-05 Revenue and cash reports](M8-05-more-reports.md) | billing, admin panel |
| [M8-04 Dashboard in one call](M8-04-dashboard-bff.md) | gateway |
| [M8-03 Role-based center home](M8-03-role-home.md) | admin panel |
| [M8-02 Fees-due tile on the portal home](M8-02-portal-fees-tile.md) | portal |
| [M6-13 Price check](M6-13-price-check.md) | billing |
| [M6-12 Partial refunds](M6-12-partial-refunds.md) | billing |
| [M6-11 Promo codes and discount dates](M6-11-promo-codes.md) | billing |
| [M6-10 One payment for several invoices](M6-10-payment-groups.md) | billing |
| [M6-09 Money edge-case tests](M6-09-money-edge-cases.md) | billing tests |
| [M7-03 Paying for the plan while signing up](M7-03-signup-plan-payment.md) | tenant, web |
| [M8-01 Money dashboard and reports](M8-01-money-reports.md) | billing |
| [M6-06 Admission fee when a student joins](M6-06-invoice-on-join.md) | billing |
| [M6-05 One-off invoices (exam, material, admission...)](M6-05-one-off-invoices.md) | billing |
| [M7-02 A center pays its plan to the platform on SSLCommerz](M7-02-center-plan-payment-sslcommerz.md) | subscription payment |
| [M7-01 Online payment with the center's own SSLCommerz account](M7-01-online-payment-own-sslcommerz.md) | 7.2; 7.1, 7.3–7.5 partly |

| [M9-02 User guide, demo center and feature videos](M9-02-user-guide-and-videos.md) | 9.7 |

| [M9-03 Portal menus, paged lists and indexes](M9-03-portal-menus-and-paging.md) | scale / UX |
| [M9-04 Every list paged, search pickers, log cursors, index review](M9-04-paging-everywhere-and-index-review.md) | scale / UX |
| [M9-05 Platform business dashboard](M9-05-platform-analytics-dashboard.md) | platform / analytics |
| [M9-06 Teacher leave notifications, history and attendance screens](M9-06-teacher-leave-and-attendance.md) | attendance / notify |
| [M9-07 Design pass on the roughest screens, and the sign-out fix](M9-07-design-pass-and-session-fix.md) | admin panel / website / gateway |
| [M9-08 Plan ended: grace period and owner-only renewal](M9-08-plan-ended-grace-and-renewal.md) | auth / core / gateway / notify / admin panel |
| [M9-09 Platform dashboard split into pages](M9-09-platform-dashboard-pages.md) | core / admin panel |
| [M9-10 Richer landing page](M9-10-landing-page.md) | website |

> **API docs:** `docs/api/API.md` + Postman collection are generated from `docs/api/endpoints.mjs` (`node scripts/gen-api-docs.mjs`). Update them with every endpoint change.

> **Feature list:** `docs/FEATURES.md` (plain list per user type). Update it with every feature change.
