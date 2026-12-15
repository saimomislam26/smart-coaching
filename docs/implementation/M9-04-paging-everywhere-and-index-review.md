# M9-04 — Every long list paged, search pickers, log cursors, index review

Follow-up to [M9-03](M9-03-portal-menus-and-paging.md) (owner request: "paged all places, add filtering where missing, check the whole project and index wisely — not unnecessarily").

## What changed

| Area | Before | Now |
|---|---|---|
| Batch **students** (`GET /batches/:id/students`) | whole batch | `limit` (≤50) + `page` + search `q`; no `limit` = plain list (≤500) as before |
| Batch **waiting list** (`GET /batches/:id/waiting-list`) | whole list, `row_number()` over all | same two shapes; `position` is the true place in the whole queue even on page 3 or when searching |
| **Who owes** / **Payments received** reports | built whole in the browser (5 000 row cap) | on-screen tables, 10 a page, search `q`; sum worked out in SQL over every match; **CSV download** (`/billing/reports/dues/export`, `/collections/export`) reads 1 000 rows at a time with an "after this row" cursor (≤100 000 rows), audited |
| **Audit trail**, **delivery log**, **payments** | OFFSET up to 10 000 | `paging=cursor` + `cursor`: no count, any depth, same cost on page 1 and page 500. UI: Newer / Older buttons. Old `page` mode still works |
| Notifications inbox | already cursor based (`before`) | unchanged |
| Teacher / batch drop-downs | first 100–200 names loaded | `PickSelect`: first 20 from the server, a small box asks the server for matches; the `<select id>` is unchanged, so forms and scripts that address it still work |
| Search / filters added | — | payments (`q`, `method`, `student_id`, `from`, `to`), users (`ids`), roster, waiting list, dues, collections |

Cursor = base64url of `[created_at::text, id]` (text keeps the microseconds, so rows sharing a millisecond are never skipped or repeated). A bad cursor is `422 BAD_CURSOR`. Helper: `parseKeyset / keysetWhere / keysetPage` in each service's `lib/pagination.ts`.

## Index review (whole project)

Rule: an index must serve a query that exists today and must not be covered by another index. Every extra index costs every write.

**Dropped (redundant)**
- core `attendance_session (tenant_id, session_id)` — `UNIQUE (session_id, student_id)` already answers it.
- billing `payments_by_student` (added in M9-03) — `payments_student (tenant_id, student_id, created_at DESC)` covers it.
- billing `student_discounts_student` — it is the front of `student_discounts_once`.

**Added (each has a search box or filter that needs it)**
- Trigram (`lower(col) LIKE '%text%'` cannot use a b-tree): core `students_code_trgm`, `guardians_name_trgm`, `guardians_phone_trgm`; billing `student_refs_name_trgm`, `student_refs_code_trgm`, `invoices_no_trgm`; auth `users_name_trgm`, `users_phone_trgm`, `users_email_trgm` (the three sit in one OR, so all three are needed).
- core `audit_log_actor (tenant_id, actor_id, created_at DESC) WHERE actor_id IS NOT NULL` — "what did this person do".

**Deliberately not added**
- Batches / teachers / classes search: a few hundred rows per center, a scan is cheaper than an index.
- `id` as a tail column of the log indexes: the cursor condition `(created_at, id) < (…)` seeks on `created_at`; only rows with the same timestamp are filtered by `id`.
- Delivery-log recipient search, audit action search beyond the prefix: no screen asks for them.
- Zero-scan indexes in the dev databases were **not** used as evidence (tables are tiny, so the planner reads them whole); the review was by query, not by `idx_scan`.

The search conditions on invoices, payments and dues use `student_id = ANY(ARRAY(SELECT … student_refs …))` so the student match is evaluated once and each side of the OR can use its own index.

## Measured on a big database (throw-away copy of the Core schema, all migrations applied, then dropped)
500 000 students (300 000 in one center, 200 000 across 200 others) and 1 500 000 audit lines (1 000 000 in one center). `EXPLAIN ANALYZE`, execution time:

| Query (big center) | Plan | Time |
|---|---|---|
| Students, page 1 | index scan `students_recent` + incremental sort | 0.6 ms |
| Students, page 500 (offset 4 990) | same, reads 5 000 index rows | 10 ms |
| Students, capped count (10 001) | index-only scan `students_filter` | 4.8 ms |
| Students, search by name fragment | BitmapOr of the three trigram indexes | 6.3 ms |
| Students, search by code fragment | BitmapOr (`students_code_trgm` does the work) | 5.1 ms |
| Audit, page 1 | index scan `audit_log_tenant` | 0.06 ms |
| Audit, deepest allowed OFFSET page (9 980) | reads 10 000 index rows | 5.0 ms |
| **Audit, cursor taken 500 000 rows deep** | index range on `created_at`, 22 rows | **0.09 ms** |
| Audit, filter by person | `audit_log_actor` | 0.6 ms |
| Audit, action prefix + day range | range on `audit_log_tenant` | 0.02 ms |

So OFFSET paging is bounded to ~10 ms by the 10 000-row guard, and cursor paging stays at about 0.1 ms at any depth. Not measured yet: invoices, payments and attendance at a million rows (same index shapes; see MVP1-GAPS C2).

## Tests added
core: audit cursor walk (25 rows, 3 pages, no gaps, `BAD_CURSOR`); roster paging + search; waiting-list paging keeps true positions. billing: dues / collections paging with totals over all pages, search, `PAGE_TOO_DEEP`; CSV downloads + audit line; payments cursor walk + search by student / payment number. notify: delivery-log cursor walk (counts only on page 1).

## Found and fixed while testing in the browser
- **Phone layout of the new portals (from M9-03):** on a 390 px phone the guardian / student / teacher pages scrolled sideways (the menu strip and the long lists widened their grid column). Fixed with `minmax(0,1fr)` columns; all 16 portal pages now fit a phone (checked page by page).
- Browser scripts updated for the new screens: they type a name into a drop-down's search box before choosing it (`pickOpt`), and press "Forgive" exactly (the page now also has "Ask to forgive").
- Results on the rebuilt stack: audit 15/15, delivery log 14/14, money reports 8/8 + 5/5, people 45/45, billing 35/35. Two scripts are **time-of-day dependent, not broken by this change**: `schedule.mjs` (builds a "tomorrow" class, which falls in next week when run on a Friday) and `attendance.mjs` (builds a class "on now" that ends after midnight when run late in the evening). Re-run them on another day.
- To run centre-registration scripts the platform's plan store (`PLATFORM_SSLCZ_STORE_ID` / `_PASSWORD`) must be blank for Core, otherwise a paid-plan signup waits for payment (`SIGNUP_PAYMENT_PENDING`); restart Core normally afterwards.

## API docs
`docs/api/endpoints.mjs` updated (roster, waiting list, audit log, delivery log, payments, dues, collections, users `ids`; two new download endpoints) and `node scripts/gen-api-docs.mjs` re-run (289 endpoints).

## Follow-up (same task): the last drop-downs, sign-in history, 1-million-row check
- Batch form: class and group are now type-to-search pickers (first 20 from the server); the subject tick-list shows 12 at a time with "show more"; the batch list's class filter is a picker too.
- Fee plans: the "which class / batch / subject / teacher / branch" choice for a price rule is a picker; names of rules already saved are still shown. Billing "fees that follow a batch": names of batches beyond the first 100 are fetched one by one instead of showing an id.
- Sign-in history of a centre (`/auth/login-history`) has cursor paging (`paging=cursor`), test added (cursor walk + `BAD_CURSOR`).
- **Billing at 1 000 000 invoices + 1 100 000 payments (one big centre, 200 000 students), run as the app role with row security on** (a throwaway Postgres):

| Query | Plan | Time |
|---|---|---|
| Invoice list, page 1 | `invoices_recent` + student lookup by key | 0.1 ms |
| Invoice list, capped count | index-only scan, stops at 10 001 | 3 ms |
| One student's invoices / payments | `invoices_student` / `payments_student` | < 0.1 ms |
| Payments, cursor page 1 / deep / method + date filter | `payments_recent` | 0.1 ms |
| Dues report page 1 | `invoices_due` | 3.6 ms |
| Open balance total | bitmap on `invoices_due` over 250 000 open invoices | 110 ms |
| Invoice search by name or number (new query shape) | matching ids first, then join | ~0.3 s |

- **Finding: with row security on, the trigram indexes are not used.** Postgres will only use an index for a search term (`LIKE`, `lower()`) that is not marked "leak-proof" when the security filter can be applied inside the same index; the trigram indexes do not hold the centre id, so the search reads that centre's rows in order instead. It is fine for normal centres (50-140 ms for a 200 000-student centre) but it means the trigram indexes only help tools that bypass row security; they cost write time, so keep them only if the owner accepts them as insurance. Marking built-in functions leak-proof needs a superuser and was **not** done. Measured as superuser, the same search is 0.2 ms, which is why the earlier students/audit numbers above are best-case.
- Invoice search was rewritten (find matching invoice ids first, then join) because the planner walked the whole newest-first index for a rare match: 3.8 s -> 0.3 s for a number, 10 s -> 1 s for a 2-letter search count.
- **Sessions list**: "my devices" and the centre-wide sessions list now show only each person's latest 3 sessions (this device is always one of them), so they need no paging.
- **Attendance at 1 250 000 marks** (250 batches, 50 000 classes, 5 000 students; app role, row security on):

| Query | Time |
|---|---|
| One student's history, 30 days / whole period (totals) | 8.5 ms |
| One student's records, one page | 1.1 ms |
| Roster of one class | 0.4 ms |
| Batch report, 30 days / whole year | 3.5 ms / 18 ms |
| Nightly low-attendance job (every student, last 30 days) | 240 ms (one full read, runs at night) |

  No change needed.
- **Delivery log at 1 300 000 lines (1 000 000 for one centre)**: the first measurement was slow: newest page 310 ms, status counts 370 ms, deep cursor 230 ms, kind filter 200 ms, because every query read the whole table. **Cause:** the clean-up job's read policy (`purge_old_read`) is OR-ed with the centre policy, and Postgres cannot use the (centre, time) index when a policy has an OR. With that policy removed the same queries take 0.1 ms, 5 ms, 0.5 ms, 0.04 ms. The clean-up needs that policy today, so it was **not** changed here; the fix is a separate database role for the clean-up (policies `TO` that role only), which needs a deployment change. At pilot sizes (a few thousand lines) this is invisible.

## Not done (tracked in `docs/MVP1-GAPS.md`, section C2)
Users list paging, the trigram-vs-row-security decision, and the delivery-log clean-up role (see above).
