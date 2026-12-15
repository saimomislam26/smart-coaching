# M3-03 — Bulk import (CSV), bulk actions, CSV export + audit trail (tasks 3.9, 3.10; closes 3.12, 3.13)

## 1. Import (3.9)
- **Upload** — `POST /students/import` and `POST /teachers/import` take the CSV text in the JSON body (`content`, optional `file_name`). Only the header and size are checked at once: a `name` column is required (`IMPORT_NO_NAME_COLUMN`), at most 10 000 rows (`IMPORT_TOO_MANY_ROWS`), not empty. The file is stored with a job row (`import_jobs`) and the call returns `202` with the job id. Headers are case-insensitive and common aliases work (`mobile`, `dob`, `parent_name` …); unknown columns are ignored and listed in `ignored_columns`.
- **Background job** — a worker (`ImportService`, started in `main.ts`, polls every 5 s; the upload also kicks it at once) claims a job atomically (`queued`, or `running` with a heartbeat older than 60 s — a crashed worker is replaced). Rows are processed in **chunks of 50 in one transaction with a savepoint per row**, so a bad row undoes only itself, and progress (`processed_rows`, counts, errors) is saved with each chunk. A restarted job **resumes after the last saved row** (tested: no duplicates). Measured: 5 000 rows in ~97 s (≈ 19 ms/row) in the test database.
- **Rows go through the normal create path** (`PeopleService.insertStudent/insertTeacher`): ID formats, validation, `student.created` / `teacher.created` events. `class`/`branch`/`subjects` are matched by name (branch also by code, case-insensitive; several subjects separated by `;` or `|`). Dates: ISO or day-first (`01/05/2010`), impossible dates rejected. Phones: `01712345678`, `+8801…`, `8801…`, `017-1234-5678` all accepted. A guardian whose phone already exists is **linked, not duplicated** (siblings). A student with the same name **and** phone as an existing one is rejected.
- **Report** — `GET /import-jobs/{id}` (status, counts, the first 200 problem rows with line number, field, reason), `GET /import-jobs/{id}/errors.csv` (the original problem rows + an `error` column, up to 1 000 rows), `GET /import-jobs` (last 20). Reading needs the read permission of that kind; another center's job is `404`.
- **Templates** — `GET /students|teachers/import/template` (header-only CSV, UTF-8 with BOM so Excel shows Bangla).
- **Not done:** `.xlsx` upload (Excel users save as "CSV UTF-8"); column mapping / preview step.

## 2. Bulk actions and export (3.10)
- `POST /students/bulk` — up to 500 ids; `status` (needs `students.student.update`) or `enroll` (needs `students.enrollment.create`, creates *requests* — approval still required). Every id is handled on its own, **including its own data-scope check** (a branch-limited clerk cannot change other branches' students; another center's id is `NOT_FOUND`), so the answer is `200` with one outcome per id.
- `GET /students/export` (`students.student.export`) and `GET /teachers/export` (`teachers.teacher.read`): CSV, same filters and **same data scope as the list** (a teacher exports only their own students), up to 50 000 rows, formula-injection guard (`=`, `+`, `-`, `@` cells get a leading `'`; phone numbers are kept).
- **Audit trail** — new table `audit_log` (RLS): `students.export`, `teachers.export`, `students.bulk.status|enroll`, `import.*.started|finished`, each with actor and a small detail record. (There is no screen for it yet.)

## 3. Plumbing worth knowing
- Migration `0008_import_audit.sql`: `import_jobs`, `audit_log`, both with RLS (+ a read-only platform policy on `import_jobs` so the worker can find open jobs across centers; it changes them inside each center's own scope).
- The JSON body limit is now `10mb` in **Core and the Gateway** (`JSON_BODY_LIMIT`). An oversized body now answers `413 PAYLOAD_TOO_LARGE` instead of `500`. The gateway also exposes `Content-Disposition` to browsers so downloads keep their file name.
- API docs: 10 new endpoints → 154 in `docs/api/API.md` / Postman (`endpoints.mjs` + generator).

## 4. Screens (admin panel)
Students: **Import students**, **Export CSV**, checkboxes with a **bulk bar** (set status / request seats; failures listed per student with the reason). Teachers: **Import teachers**, **Export CSV**. The import panel shows the columns, the template download, a progress bar, the per-row problems and a "download the problem rows" button. Bangla + English; phone width has no sideways scroll.

## 5. Tests
- `services/core/test/import.test.ts` (20): CSV reader/writer (quotes, CRLF, BOM, `;`), dates, template, bad-file refusals (no job created), a mixed file with 7 kinds of bad rows (numbers, fields, shared guardian, duplicate, Bangla, comma in quotes), only-bad-rows, phone formats, resume after a "dead" worker (and a live job left alone), permissions and per-center job access, **5 000-row import**, teacher import, bulk status/enroll (per-id results, other center's id, full batch, duplicates, permission per action, branch scope, audit), export (filters, formula guard, BOM bytes, guardian + batches, audit, teacher scope, permission) .
- `isolation.test.ts` extended: new tables, an import job fixture per center, attack bodies for the new write routes, and a "batch route" rule (B's bulk call must only produce failures).
- `scripts/e2e/bulk.mjs`: 26 browser checks through the whole stack. Final totals are in the task summary.
