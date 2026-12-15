# M1-09 — Center Screens + Registration Wizard (task 1.12)

> **Update (M1-10):** the logo/banner uploader now handles Cloudinary's signed POST as well as S3 PUT; the sign-up wizard has a 5th step (plan); accept-invitation also exists on the website; `/center` shows the plan card; the 'rate limit on refresh' finding is mitigated for visitors (the refresh call only happens when a sign-in hint cookie exists) but still applies per IP to signed-in users.

Frontends: **admin-panel** (`app/center/*`, `components/center/*`, `lib/files.ts`, dictionary `c` in `lib/i18n.ts`) and **web-app** (`components/register-form.tsx`). One small backend hardening in **Core** (file storage optional). No endpoint was added or changed (one new error, `503 STORAGE_UNAVAILABLE`, is documented in `docs/api/`).

## Screens (all in Bangla + English; the dictionary type makes a missing translation a compile error)
Sidebar of `/center`: Overview · Profile · Branches · Users · Roles · Settings.
- **Profile** (`/center/profile`): name, phone, email, district/address, default language, mediums, curricula. **Logo & banner** upload (`ImageUpload` + `lib/files.ts`): picks a file → instant client checks (type, size) → `POST /files/uploads` → browser `PUT`s to the signed link → `POST /files/:id/complete` → shows the signed view link; replace / remove.
- **Branches**: list (incl. inactive), add, inline rename, activate/deactivate, delete; main branch has no delete/deactivate; the multi-branch limit error explains how to switch the feature on.
- **Settings**: one card per setting key (8), driven by a typed spec that mirrors the server schemas (the server still validates). Each card saves on its own, sends `version`; a `409 VERSION_CONFLICT` shows "someone else changed this" and reloads the newer values. Grading scale is a row editor.
- **Users**: search + type/status filters + paging, invite (phone/email, staff/teacher, roles, optional "limit to one branch"), edit details, change roles, suspend/activate, send reset code. Buttons are hidden for permissions you don't have; you can't suspend yourself.
- **Roles**: list with standard/custom badge, user count, permission list; create/edit/delete custom roles with a grouped tick-list of the permission catalog. Permissions the signed-in person doesn't hold are greyed out (same rule as the server's `PRIVILEGE_ESCALATION`); a role in use can't be deleted (friendly message).
- **Registration wizard** (website `/register`): 4 steps — who you are (center/solo) → center details (name, code preview built from the name, phone, district, address) → how you teach (models, medium, curriculum; solo tutors aren't offered multi-branch) → owner account + review. Each step is validated before "Next"; "Back" keeps input; a duplicate center code jumps back to the center step. Now also sends phone, address, mediums and curricula (Core already accepted them).
- **Accept invitation** (admin panel `/invite`, linked from the sign-in page): without it an invited person had no screen to set their first password (the forgot-password flow issues a *reset* code for people who already have a password, an *invite* code only for those who don't, and the website/panel forms only redeem reset codes). Enter phone/email (+ center code if asked) + 6-digit code + new password → `POST /auth/invite/accept` → sign in.
- **Client-side checks before sending** (`lib/validate.ts`, both frontends; used by invite, forgot-password and the wizard): a 5-digit code or a 5-character password used to come back from the server as a generic `BAD_REQUEST` and show "Something went wrong"; it now shows the precise message.
- Shared: `ApiError` now carries the server's field-level problems (`errors[]`), `errorText()` turns a code + problems into friendly text, `Alert`, `can()` (same wildcard rule as the server).

## Verified in a real browser (headless Chrome against the Docker stack)
Scripts are in `scripts/e2e/` (see its README; not in CI yet):
- `admin-center.mjs` — **32 checks**: sign-in, sidebar, profile save + persistence, upload validation messages, branch limit message → switch feature on → add/rename/deactivate/delete branch, **stale settings save rejected + newer value loaded**, grading row, custom role create (+ "in use" refusal), user search/invite/edit/suspend/activate, owner can't suspend self, Bangla. No console errors.
- `register-wizard.mjs` — **15 checks** at phone width (420 px): step validation, code preview, back keeps input, bad phone/weak password stopped, success, duplicate code → back to step 2, no horizontal scroll, Bangla.
- `invite.mjs` — **10 checks**: owner invites → wrong code refused → weak password refused → right code sets the password → the invited receptionist signs in → page shows they lack the permission and has no "Invite person" button → code can't be reused → Bangla.
- `upload.mjs` — logo + banner upload → render via signed link → replace (old object deleted in storage) → remove → persistence after reload, using a tiny S3-compatible stand-in (MinIO could not be pulled in this environment; the script now uses `fake-cloudinary.mjs`, see M1-10).
Test data created by these runs was removed from the dev databases; demo-center settings restored (multi-branch off, fee due day 10).

## Core hardening found while testing (not in the task, but required for it to work)
- The running Core container pre-dated task 1.10 (no `files` table) — rebuilt; migration `0002_files` is now applied on the real stack.
- File storage was a hard start-up dependency (`depends_on: minio`) and an outage would have been a 500. Now: **storage is optional at start**; the bucket is created on first use; any storage failure is a clean **`503 STORAGE_UNAVAILABLE`** (upload request and "complete"), the rest of the API is unaffected. Tests added (cold start with storage down, outage during complete, retry works). Core: **93 tests**.
- **Signatures checked against AWS's reference implementation (botocore):** the PUT link (with signed content type) and the GET link produced by the live API are byte-identical to botocore's. Plus the AWS documentation vector in the repo's tests.

## Findings / to decide
1. **Gateway rate limit on `/auth/refresh` (10 per minute per IP, same strict bucket as login).** Every full page load calls refresh to restore the session. A coaching center's staff and students typically share **one IP (their wifi)**, so a handful of people reloading in the same minute can lock each other out with 429. Not changed here (gateway policy). Suggest: a much higher limit (or per-session key) for refresh — a stolen-secret guess is infeasible (256-bit), unlike login.
2. **Still unverified: real MinIO** (image pull denied here). Everything else in the upload path is verified (signing vs botocore, the UI flow vs a stand-in, error paths on the real stack). First thing to do where MinIO can be pulled: `scripts/up.sh`, sign in, upload a logo on the profile page. MinIO's browser CORS defaults to allow-all; if you tighten it, allow `PUT` with `Content-Type` from the admin-panel origin.
3. `scripts/up.sh` now starts MinIO for Core too — on a machine that can't pull it, start Core alone: `docker compose --profile app up -d app` in `services/core`.

## Deliberately not on screen yet (still 🔌 in `docs/FEATURES.md`)
Business-model editing, calendar (open days/holidays), academic years, login-history / active-sessions views, student/guardian lists (M3).
