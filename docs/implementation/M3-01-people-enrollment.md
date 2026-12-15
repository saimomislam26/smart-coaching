# M3-01 — People & enrollment: students, guardians, teachers, enrollments, waiting list (tasks 3.1, 3.2, 3.6, 3.7, 3.8, 3.11; 3.3, 3.5, 3.12 partly)

Staff add students and teachers, request a seat in a batch, and an approver accepts it. Everything lives in **Core** behind Postgres row-level security like M2.

## 1. Data (migration `0007_people.sql`)
`id_counters`, `students` (QR token, trigram indexes on name and phone), `guardians`, `student_guardians` (one primary per student), `teachers`, `teacher_subjects`, `teacher_branches`, `teacher_availability`, `enrollments`, `enrollment_history`, `waiting_list`. `batch_teachers.teacher_id` now has its foreign key. RLS enabled + forced + policy on every table (the isolation test checks this automatically). One live (requested/approved) enrollment per student and batch is a partial unique index.

## 2. API — `docs/api/API.md` §9c (140 endpoints now, 36 new)
- **IDs:** `numbering.formats.student_id` (default `STU-{YYYY}-{SEQ:4}`) and `teacher_id` (default `TCH-{SEQ:3}`), tokens `{YYYY} {YYYYMM} {SEQ:n}`. The counter is an upsert on `id_counters` (safe under concurrency, numbers never reused); an ID typed by hand is skipped.
- **References** (class, branch, subject, guardian, teacher, student, batch, `to_batch_id`) are checked through the RLS-scoped `own()` helper because a foreign key alone would accept another center's id. Each field has its own cross-center test.
- **Enrollment state machine:** `requested → approved | rejected | cancelled`, `approved → withdrawn | transferred`; the rest is final; re-enroll creates a fresh request. **Approval is mandatory** — nothing starts approved (a transfer creates the new seat already approved because an approver did it). Permissions: `approve`/`reject`/`transfer` need `students.enrollment.approve`; request/cancel/withdraw need create/update.
- **Seats = approved enrollments.** Approve and transfer lock the batch row (`FOR UPDATE`), so two approvals can't both take the last seat (tested with parallel calls). A full batch refuses new requests with `BATCH_FULL` (use the waiting list). `max_batches_per_student` and `allow_waitlist` from the `enrollment.rules` setting are honoured.
- **Waiting list:** FIFO; promote needs a free seat and creates a *request* (still needs approval).
- **Events (outbox):** `student.created`, `student.status.changed`, `teacher.created`, `enrollment.requested|approved|rejected|cancelled|withdrawn|transferred`, `guardian.link.changed` (`{guardian_id, guardian_user_id, student_id, linked}`).
- **Scope (task 3.11, in the queries, not only the guards):** guardian/student → only their ids (`GUARDIAN_NOT_LINKED` 403); teacher → only students enrolled in batches they teach (matched through `teachers.user_id`), and only their own batches' student lists; branch-limited staff → their branches' students. A teacher account not yet linked to a teacher record sees nothing.
- Batch deletion now also refuses while it has students or pending requests (`BATCH_IN_USE`); `enrolled` / `available` on batches are real.
- **Search (3.2):** name / phone / ID with `LIKE` (wildcards escaped) over trigram indexes. Measured on 50,000 students: worst case (name OR phone OR ID in one query) 63 ms, name-only 4 ms (target < 200 ms).

## 3. Screens (admin panel, tasks 3.12 partly)
`/center/students` (list, filters, add/edit form, detail panel with guardians and seat request), `/center/teachers` (list, filters, form with subjects and workload), `/center/enrollments` (approval queue, new request, approve/reject/withdraw/move/enroll again), and a **People** panel on each batch row (teachers, approved students, waiting list). Bangla and English; validation messages appear before anything is sent; phone width has no sideways scroll.

## 4. Tests
- `services/core/test/people.test.ts` (24): ID formats, search incl. Bangla, validation, soft delete rules, guardians + events, teachers + workload + batch assignment, the whole state machine, duplicates, capacity race, transfer, waiting list, scope rules, permissions, per-field cross-center refusals.
- `isolation.test.ts` extended: new tables, fixtures for student/guardian/teacher/enrollment/waiting entry, an attack body for every new writing route (the suite fails if one is missing).
- Browser: `scripts/e2e/people.mjs` — 33 checks.

## 5. Not done yet (next)
- **3.3 / 3.4 / 3.5 are now done** — see [M3-02](M3-02-guardian-teacher-logins.md).
- **3.9 / 3.10:** CSV/XLSX import, bulk actions, export.
- Student photo upload (only a URL field), availability editing screen.
