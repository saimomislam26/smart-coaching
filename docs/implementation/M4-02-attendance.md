# M4-02 — Attendance: class sheets, QR cards, corrections, teacher attendance, reports, alert jobs and emails (tasks 4.8–4.12; 4.13–4.16 partly)

Second slice of M4. Backend in **Core** (row-level security like the rest), emails composed by **Notify**, screens in the admin panel and the website.

## 1. Data (migration `0013_attendance.sql`)
- `student_attendance` — one row per (class, student): status `present | absent | late | excused | left_early`, method `manual | qr | teacher`, arrival / leave time, absence reason.
- `attendance_corrections` — a request to change a mark after the editing window: old / requested status, reason, decision and note. Only **one pending request** per student and class (partial unique index).
- `teacher_attendance` (one row per teacher and day: present / absent / late / leave, check-in / out, note), `teacher_leaves` (date range, reason, pending / approved / rejected).
- `attendance_alerts` — remembers which low-attendance / monthly-summary emails were already sent (primary key tenant + student + kind).
- All five tables have the tenant isolation policy; `core/test/isolation.test.ts` covers them (tables, new routes, the QR token as a leak marker).
- Settings: `attendance.rules` gained `low_attendance_percent` (75) and `low_attendance_min_classes` (5) next to `late_after_minutes` (10), `lock_after_hours` (48) and `notify_guardian_on_absence`.

## 2. Rules
- **Roster** = students with an *approved* enrollment in the class's batch and status `active`. Teachers only see/mark their own (or their batch's) classes; others get 404.
- **Editing window:** opens 30 minutes before the class starts (`SESSION_NOT_STARTED`), closes `lock_after_hours` after it ended (`ATTENDANCE_LOCKED`) — afterwards only corrections. Bulk marking is all-or-nothing (`NOT_ENROLLED` refuses the whole request); `rest` fills only students with no mark.
- **QR cards:** the payload is `SC:<secret token>` (the token is per student; `POST /students/{id}/qr-token` replaces it). A scan finds the student, picks the class that is on now (`NO_CLASS_NOW`, `AMBIGUOUS_CLASS` → resend with `session_id`), marks present or late (after `late_after_minutes`), method `qr`. A second scan changes nothing. Unknown, replaced and other-center tokens all answer the same `INVALID_QR`; inactive students `STUDENT_NOT_ACTIVE`.
- **Percentage** = attended ÷ (attended + absent); excused classes are ignored; `left_early` counts as attended.
- **Corrections:** anyone who may record attendance can ask (reason required); only `attendance.record.update` holders decide; approving upserts the mark. Others see only their own requests.
- **Teachers:** check-in is *late* if their first class that day started more than `late_after_minutes` ago; a second check-in changes nothing; check-out needs a check-in; staff can set a day by hand; approved leave shows as `leave`. Monthly view gives counts and hours.
- **Emails (through the Core → Notify relay, pattern `attendance.*`):** `attendance.absent` is queued only for a *new* absence (not when it was already absent), only if `notify_guardian_on_absence` and the center's email setting are on, and only if the class ended less than 24 h ago. Core puts the recipients (guardians + the student if they have an email, de-duplicated) and class details into the event (`notice`); Notify only writes and sends (English / Bangla); one bad address never stops the others, a total failure is retried.
- **Jobs (`AttendanceJobsService`, hourly, advisory lock so only one instance works, `ATTENDANCE_JOBS=off` to disable):** *low attendance* — last 30 days, at least `low_attendance_min_classes` classes, below the threshold → one email per student every 14 days, re-armed after recovery; *monthly summary* — on the 1st–3rd (center time) for the month just ended, once per student.

## 3. API — `docs/api/API.md` §9e (21 endpoints; reference now 207)
Roster, bulk mark, ID card, scan, corrections (list / ask / approve / reject), `GET /me/attendance`, reports (batch / low / student, each with `format=csv` needing `attendance.record.export`), teacher check-in / check-out / day sheet / set a day / month, leave (list / ask / approve / reject). `GET /students/{id}/id-card` needs `students.student.read`.

## 4. Screens
- **Admin panel:** the attendance sheet inside the class panel on **Schedule** (and a correction request on locked classes); a new **Attendance** page with tabs *Scan ID card* (camera where the browser has `BarcodeDetector`, otherwise type the code; asks which class when two overlap), *Corrections*, *Reports* (batch + low list + CSV), *Teachers* (day sheet, leave approval), *ID cards* (search, print, replace). English and Bangla.
- **Website:** teachers get *Take attendance* (open a class, mark, "everyone else present"), check in / out and a leave request; students and guardians get their percentage and latest classes per child.

## 5. Tests
- `core/test/attendance.test.ts` (22): roster, bulk marking and `rest`, validation and all-or-nothing, locked / not-yet-open windows, teacher scope, absence-email rules (dedupe, settings off, email off, > 24 h old), QR (present / late / duplicate / unknown / replaced / other center / inactive / ambiguous / teacher scope), corrections (permissions, one pending, approve / reject), reports (percentages, low list, CSV permission), student / guardian / teacher scope, teacher attendance and leave, both alert jobs (idempotence, re-arming).
- `notify/test/email.test.ts` +3 (absence, low, monthly, Bangla, failure handling); isolation test extended.
- Suites at the end of this slice: Core 259, Notify 74. Browser: `scripts/e2e/attendance.mjs` (28 checks).

## 6. Not done yet
offline attendance drafts (8.8), SMS (MVP 2).

**Update:** the Teachers tab now also has a leave list with Waiting / Approved / Rejected filters, a form to file leave for a teacher, and a monthly summary (counts and hours worked per teacher and month). No API change. Browser test `attendance.mjs` is now 31 checks.

**Leftovers finished:** the batch report now has *Download Excel* (made in the browser with `write-excel-file`, so no API change) and *Print / PDF* (a clean print page; the browser's Save-as-PDF keeps Bangla text correct). Load test `scripts/e2e/scan-load.mjs`: 500 students scan their cards in one class — all accepted exactly once, 500 scans in ~8 s at 20 parallel (60/s), p50 330 ms, p95 466 ms; a second scan of every card changes nothing. Real traffic (~100 scans/min over 5 minutes) is far below the gateway's 300 requests/min per IP limit. Also fixed a screen race: a slow answer for an old filter could overwrite the leave list. `attendance.mjs` is now 33 checks.
