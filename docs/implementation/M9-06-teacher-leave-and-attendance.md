# M9-06 — Teacher leave notifications, history and attendance screens

## Why
- A teacher's approved leave never reached their bell. Core created `teacher.leave.approved/rejected`, but its event subscriptions never listed `teacher.leave.*` for Notify, so the event went to nobody (and Notify had no handler for it anyway).
- A teacher could only *ask* for leave; they could not see what happened to it.
- The admin Teachers tab put filters and a plain-text list in one card; the teacher attendance box was a bare table of selects.

## What changed
- **Core** — `decideLeave` builds a notice for the teacher (in-app always, email when the center's email setting is on). `GET /teacher-leaves` is now paged (`page`, `limit`), searchable (`q`), filterable (`status`, `from`, `to`, `teacher_id`) and returns `counts` per status, `days`, `decided_at`. New `GET /teacher-attendance/today` for a teacher's own check-in state. The day sheet now returns `classes` (the screen used to read a field that did not exist).
- **Subscriptions** — `teacher.leave.*` → Notify added to `services/core/.env`, `.env.example` and `docker-compose.yml` (**an existing deployment must add it to its own `EVENT_SUBSCRIPTIONS`**).
- **Notify** — handlers for `teacher.leave.approved` / `teacher.leave.rejected` (`email/leave-content.ts`, English + Bangla), delivered through the same fan-out as class and fee notices.
- **Admin panel** — new `components/center/teacher-attendance.tsx`: three sub-tabs (Day sheet · Leave requests with a waiting badge · Monthly summary). Leave: filter card, then card list with Pager, reject asks for confirmation. Day sheet: day switcher, summary tiles, search, one-tap status buttons.
- **Teacher portal** — **My day** card on Take attendance; **Leave** shows the request form plus the teacher's own history (filter chips with counts, 5 per page).
- **API docs** — `docs/api/endpoints.mjs` (list, today, approve, reject) regenerated with `node scripts/gen-api-docs.mjs`.

## Tests
Core attendance 24 passed (notice payload, paging, search, counts, date range, own-history, today); Notify email 32 passed (approved / rejected, English + Bangla, nothing listed). Checked in a browser end to end: teacher files, admin approves on screen, teacher's bell shows "Your leave was approved".

## Not done
- Managers are not notified when a teacher *files* a request (they see the waiting badge on the tab).
- The `scripts/e2e/attendance.mjs` teacher section still targets the old select / single-card layout and needs updating before it is re-run.
