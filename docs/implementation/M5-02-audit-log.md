# M5-02 — Audit log viewer

**Tasks:** 5.7 partly, 5.9 partly. **Date:** 2026-11-10.

## 1. What it does
The owner gets an **Audit log** page (admin panel → Center → Audit log) showing who did what: each line has the person's name, a plain sentence ("Approved an enrollment"), a short summary ("requested → approved · No seat") and the time (Asia/Dhaka). Filter by kind of action, person and dates; "Show details" opens the full before / after; "Download CSV" exports the filtered lines. Phone layout: lines stack, nothing scrolls sideways. English and Bangla.

## 2. How it works
- Core already had `audit_log` (task 3.10: exports, bulk changes, imports). **New lines** written in the same transaction as the change, with `before` / `after`: every enrollment status change (`enrollment.approved / rejected / cancelled / withdrawn / transferred`), `settings.updated` (old and new value), `students.deleted`, `teachers.deleted`, `attendance.correction.approved / rejected`, and `audit.export`.
- **API** (`docs/api/API.md` §9g): `GET /audit-log` (filters `action` prefix, `actor_id`, `from`, `to`, paging) and `GET /audit-log/export` (UTF-8 CSV with BOM, newest 5 000). Permission `users.audit.read`, which only the owner role has (center admins do not). `%` / `_` in the action filter are plain text.
- Actor names are not stored (Auth owns users): the page reads `GET /auth/users` and maps ids to names; unknown ids show "Unknown user", system lines "System".
- Row-level security keeps every center's lines separate.

## 3. Tests
- `core/test/audit.test.ts` (4): the new lines with before / after, filters + paging + validation, permission and center isolation, CSV (BOM, columns, export is itself logged). Core total 263.
- Browser: `scripts/e2e/audit.mjs` (9): API lists the lines, a platform admin gets 403, the page shows the owner's name and plain sentences, summary text, details, group filter, CSV download, phone layout, no console errors.

## 4. Not done yet
Role-change and login events (live in Auth: an Auth-side audit table + the same viewer), refund / waiver / payment-verify lines (come with billing, M6), retention / archiving, a separate event consumer (Core writes directly in its own transaction instead — simpler and atomic), delivery log and template editor (rest of M5).
