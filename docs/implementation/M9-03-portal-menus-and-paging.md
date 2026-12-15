# M9-03 — Portal menus, paged lists and indexes

## Why
Owner feedback: the student / teacher / guardian pages put everything on one long page, and many lists showed every row. Lists must be paged
(10 rows, 5 in short lists) and stay fast with millions of records.

## Portals (website `:3200`)
- `/student`, `/teacher`, `/guardian` now share one layout with a **menu** (side menu on a computer, scrolling tabs on a phone) and one section per page:
  - Student: Overview · Classes · Attendance · Fees · Account
  - Guardian: Overview · My children · Classes · Attendance · Fees · Account
  - Teacher: Overview · Classes · Take attendance · Leave · Account
- Code: `frontends/web-app/app/[role]/layout.tsx` + `[[...section]]/page.tsx`, `components/portal/{shell,sections,section-view}.tsx`; `attendance-panel.tsx` and `fees-panel.tsx` were split / paged; `ui/pager.tsx` (Previous / Next, Show more). Old `portal-home.tsx` / `portal-page.tsx` removed.

## Paging rules (all services)
- Every list answers `{ data, meta: { page, limit, total, has_more } }`. `total` is counted with `LIMIT 10001`, so it stops at 10,000 (`total_capped: true`) and a count never scans a whole table.
- `page × limit` beyond 10,000 rows → `422 PAGE_TOO_DEEP` (search or filter instead). One helper per service: `src/lib/pagination.ts`.
- Portal endpoints are paged on the server: `/me/schedule` (`limit`, `page`), `/me/attendance` (`student_id`, `limit`, `page`; the percentage comes from one aggregate over the period), `/billing/me/fees` (`limit`, `invoices_page`, `payments_page`; `total_due` is summed in SQL over all open invoices — before, it was summed over the first 100 only).
- Date filters use the class time directly (`starts_at >= …`) instead of casting every row, so the index can be used.
- Admin panel: invoices (10), payments to check (10), decided payments (5), fee assignments (10), fee plans (10) are paged by the server; correction requests, teacher day table, leave requests and forgive requests show 10 / 5 with "Show more"; students are chosen by **searching** (`StudentSearch`), not from a 100-row drop-down (new request, waiting list, one-off fees).

## Indexes (migrations `core/0019`, `billing/0011`, `auth/0005`)
students (tenant, created_at, id); teachers / guardians by name; batches recent; enrollments queue (tenant, status, created_at); attendance (student, session) INCLUDE status; class_sessions by teacher (substitute or teacher) and time; teacher attendance by day; correction / leave queues; invoices recent and a family's open invoices; payments recent and by student; users recent; login history recent. On a big live database create them with `CREATE INDEX CONCURRENTLY`.

## Tests
core 290/290 (new: paged `/me/schedule`, paged attendance history, deep-page refusal), billing 163/163 (new: paged family fees), auth 165/165, notify 98/98, gateway run. Browser scripts updated for the new menus and the student search (`people`, `attendance`, `billing`, `promo`).

## Docs
API docs regenerated (`docs/api/`): paging rules in the intro, new query parameters on the three portal endpoints. FEATURES.md updated. Remaining scale work is listed in `docs/MVP1-GAPS.md` (section C2).
