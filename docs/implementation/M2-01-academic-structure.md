# M2-01 — Academic structure: levels, classes, subjects, rooms, batches, starter template (tasks 2.1–2.6)

Owner builds **level → class → subjects → batch**, including a one-to-one and a hybrid batch (M2 exit criteria). Everything lives in **Core**; every table is behind Postgres row-level security like the rest of Core.

## 1. Data (migration `0006_academic.sql`, task 2.1)
`education_levels`, `groups`, `subjects`, `classes`, `class_subjects` (a subject can be limited to one group), `courses` (structure only), `classrooms` (per branch), `batches`, `batch_subjects`, `batch_teachers`. Deletes are **soft** (`deleted_at`); names/codes are unique only among live rows, so a deleted name/code can be reused. Class names are unique **per medium** (Class 9 Bangla and Class 9 English can both exist). Batch CHECKs back the rules up in the database: `end_date >= start_date`, `one_to_one ⇒ capacity = 1`. `batch_teachers.teacher_id` has no foreign key yet — teachers arrive in M3 (3.5), which adds it; the table exists now so duplicating a batch already copies its teachers.

## 2. API (tasks 2.2, 2.3) — see `docs/api/API.md` §9b (104 endpoints now)
- CRUD: `education-levels`, `groups`, `subjects`, `courses`, `classes` (+ `PUT /classes/:id/subjects`), `branches/:id/classrooms` + `classrooms/:id`, `batches`. Permissions `academic.{level,group,subject,course,class,classroom,batch}.{create,read,update,delete}` (**the Auth permission catalog gained `level`, `group`, `course`, `classroom`**; standard roles use `academic.*` wildcards, so existing owners/coordinators/branch managers get them without a data change).
- A referenced id (class, group, branch, session, subject, level …) must belong to **this center**: a foreign key alone would accept another center's id, so the service checks each reference through the row-level-security-scoped connection (`own()`), with the failing field named in `errors[]`.
- **Batch rules:** code upper-cased and unique; one-to-one forces 1 seat; offline batches have no online link; completed/cancelled batches are locked; open/running cannot be deleted. **Status flow** `draft→open|cancelled · open→running|draft|cancelled · running→completed|cancelled · cancelled→draft`; opening needs ≥1 subject.
- **Plan-limit hook (2.2):** `PLAN_LIMITS` in `src/tenant/plans.ts` (`max_active_batches`: trial 3, basic 10, standard 30, premium unlimited — **placeholders** like the prices). Checked when a batch *becomes* open/running (moving open→running isn't a new seat) → `403 PLAN_LIMIT_REACHED`.
- **Duplicate:** one `INSERT … SELECT` copies setup + subjects + teachers into a new **draft** (`cloned_from_id`), default name "… (copy)", next free code (`M-9` → `M-9-2`); every field can be overridden.
- Capacity: `enrolled` is 0 until enrollment exists (M3); the response shape (`enrolled`, `available`, `is_full`) is already final. Roster `GET /batches/:id/students` and `PUT /batches/:id/teachers` from the API spec are **not built yet** — they need students/teachers (M3).
- Dates come back as `YYYY-MM-DD` (`to_char`), not as timezone-shifted JavaScript dates (a test caught `2027-01-01` returning as `2026-12-31T18:00Z` on a UTC+6 server).

## 3. Starter template (2.4)
`src/academic/templates.ts` — `nctb`: 4 levels, Class 1–12, Science/Commerce/Humanities, 20 subjects, 111 class-subject links (group subjects only in Class 9–12). `POST /academic/templates/apply` (and `starter_template: "nctb"` at registration, inside the same transaction as the new center) is **additive and idempotent**: anything with the same name is kept and counted as "skipped". More templates (Cambridge, madrasa …) = add an entry to the list.

## 4. Screens (2.5, admin panel)
- **`/center/academic`:** starter-structure card (only while the center has no classes), then levels, groups, subjects (code, search), classes (level, medium, subjects with an optional per-group restriction), classrooms per branch. Same pattern everywhere: do one thing → say what happened → reload from the server; in-use items explain themselves.
- **`/center/batches`:** list (search, status/mode/class filters, paging), 3-step create/edit wizard (editing saves from any step and waits for the batch to load), status buttons that only offer legal moves, duplicate panel, delete. Bangla + English, phone width checked.
- **Website sign-up wizard** gets an optional "Set up Class 1–12 for me" tick (sends `starter_template`).

## 5. Tests (2.6)
- Core `test/academic.test.ts` (17): CRUD + uniqueness + soft-delete reuse, validation, in-use protection, rooms, batch creation rules and filters, edit rules, full status flow, duplicate, **plan limit** (3 open → 4th refused → freed by cancelling → lifted by upgrading), template import twice / with pre-existing data / at registration, permissions, and **each foreign reference to another center refused field by field** (a mutation test showed that the combined attack in the isolation suite alone can hide a missing check, so each field is proven separately).
- `isolation.test.ts` now also covers all new tables and every new route automatically (fixtures for levels, groups, subjects, classes, courses, rooms, batches, batch teachers; the new routes need attack bodies or the suite fails). It also found a real gap: `GET academic/templates` did not require a center — fixed.
- Browser: `scripts/e2e/academic.mjs` (39 checks) and `register-wizard.mjs` (21). Existing `admin-center.mjs` still 32/32.
- Totals: Core 138, Auth 142 (unchanged), Notify 59, Gateway 38.

## 6. Not in M2 / notes for later
- Courses have an API but no screen (structure only in Phase 1, as planned).
- Teacher assignment to batches (3.6) and roster/enrollment counts (3.7) fill in the "Teachers" and "Seats" columns later.
- `max_active_batches` values are placeholders until pricing is decided.


## Follow-up: refresh-token leeway (owner approved)
A replay of the just-rotated refresh token within `REFRESH_REUSE_LEEWAY_SECONDS` (default 10, `0` = off) is treated as a tab race: 401 `INVALID_REFRESH_TOKEN`, session kept. After that it is theft: session revoked. API doc line updated.
