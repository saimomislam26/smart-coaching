# M3-06 — One login, many centers (guardian and student)

Owner decision (2026-11-09): a student or guardian who belongs to several coaching centers signs in **once**, sees each center (name + logo), opens one, and sees only that center's own data.

## Design (tenant isolation is unchanged)
- Every center still has its **own login row** for the person (`users`, per tenant) and its own student/guardian records. Rows that belong to the same person share an **`account_id`** (migration Auth `0004_account_groups.sql`) and an **identical password hash**. There is no global table of people, so nothing crosses the row-level-security boundary; the group id is only read in the narrow system scope of the sign-in flows.
- **Joining:** when a guardian/student accepts an invitation with an email that already has an active guardian/student login elsewhere, they must type the existing password (the code only proves the email). Wrong password → `409 ACCOUNT_EXISTS`, nothing changes and the code stays valid. Right password → the new row gets that hash and the whole group gets one `account_id`.
- **Sign-in:** `POST /auth/login` without a center: after the password is right, one open center → straight in (as before); several → `200 { choose_center, centers[] }` (no token, no cookie), the client signs in again with the chosen `tenant_id`. Suspended/pending centers are not offered. Wrong passwords never reveal the list. Failed attempts and lockout count for the whole group.
- **Switching:** `GET /auth/me/centers`, `POST /auth/switch {tenant_id}` (needs the current token, no password; opens a session in the other center and ends the current one).
- **Password:** change and reset update every login of the group and sign out the other devices everywhere (the device that changed it stays).
- **Names and logos** come from Core: Auth calls Core's signed internal endpoint `POST /internal/core/center-cards` (`INTERNAL_KEYS["auth"]` in Core, `CORE_URL` + `CORE_INTERNAL_SECRET` in Auth). If Core is unreachable the cards still work and show the center code as the name.
- **Not merged on purpose:** staff and teachers (one login per center, still asked for the center code); two different emails; phone numbers (no SMS yet).

## Student login
`POST /students/{id}/invite` (migration Core `0010_student_accounts.sql`: `students.user_id`) and `GET /student/me` (own record, class, batches, guardian names without contact details; read live). The admin panel has an "Invite student to sign in" button when the student has an email.

## Screens
Website: the sign-in shows the center cards (logo or initial, name, role, children); the portal has "Switch center (N)" and a **My centers** page (`/centers`); the student portal shows class and batches; the invite page explains `ACCOUNT_EXISTS`. Admin panel: student invite button. Bangla + English.

## Delivery
All codes and notices go by EmailJS (also in development). Reserved test addresses (`example.com`, `*.test`) are skipped by Notify when `SKIP_RESERVED_EMAIL=true` (dev default) so tests never use the EmailJS quota; real addresses are always sent.

## Tests
Auth `account-group.test.ts` (12) — first center unchanged, wrong password keeps the code, joining, center list with names/logos/children, no list before the password, choosing by id or code, switch (old session ends, unknown center 404), suspended center not offered, password change/reset across centers, shared lockout, student + guardian with one email, staff not merged. Core `people.test.ts` +3 (student invite, `/student/me`, center cards signed-only). Browser/stack: `scripts/e2e/centers.mjs [--ui]` — 27 checks with two real centers (invite → join → choose → switch → student login → website cards and switcher). API docs: 4 new/changed endpoints → 164.
