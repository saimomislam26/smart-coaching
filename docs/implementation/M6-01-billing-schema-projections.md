# M6-01 — Billing tables and local copies of students and enrollments

**Task:** 6.1 done. **Date:** 2026-12-08.

## 1. What it does
Groundwork for billing. Nothing new on screen and no new API endpoint (so `docs/api/` is unchanged). The Billing database now has its tables, and Billing keeps its own up-to-date copy of every student and enrollment.

## 2. How it works
- Billing migration `0001_billing.sql`: the tables of `04-ER-DIAGRAM-AND-DB-SCHEMA.md` §6, with forced row-level security on each. Differences from the design:
  - References between billing tables are `(tenant_id, id)` pairs, because foreign keys are not filtered by row-level security.
  - `enrollment_refs.subject_ids` is a list (a batch can teach several subjects).
  - `ledger_entries` is append-only through a trigger (update, delete and truncate fail).
- Core `people/snapshots.ts`:
  - New event `student.updated` with the full state (including class, branch, primary guardian phone and a deleted flag), sent on create, edit, status change, delete, guardian link / unlink and guardian phone change.
  - Every `enrollment.*` event now carries `snapshot` (a transfer also `new_snapshot`).
  - A request cancelled because the student became inactive now sends `enrollment.cancelled` (before, nothing was sent).
- Billing `projections.ts` overwrites its copy only when the event's `as_of` is not older than the stored one, so a late retry cannot undo a newer change.
- Core migration `0015_billing_backfill.sql` announces all existing students and enrollments once.
- Core's `EVENT_SUBSCRIPTIONS` (compose and `.env`) sends `student.updated` to Billing.

## 3. Tests
- `billing/test/projections.test.ts` (10): create / update, late and repeated events, deleted student, transfer, isolation, row-level security on every table, cross-center reference refused, ledger cannot change. Billing total 54.
- `core/test/people.test.ts` +4: student snapshots, enrollment and transfer snapshots, auto-cancel event, backfill has the same shape as live events. Core total 274.
- Dev stack after rebuild: 395 students and 221 enrollments identical in Core and Billing, no dead deliveries.
- Tests ran against a throwaway Postgres where the app role was granted `CREATE` on the database (see §4).

## 4. Not done yet
- A later change to a batch (teacher, class, subjects) does not refresh enrollments already copied. Fee assignment (6.4) takes a price snapshot, but price rules by teacher or subject should be checked against this.
- `package_code` stays empty: Core has no custom enrollment packages yet.
- `db/init/01-roles.sql` does not grant the app role `CREATE` on its database, which the tests need to make their throwaway schemas. A freshly created database (as in CI) fails them.
