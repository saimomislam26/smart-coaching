# M3-02 — Guardian & teacher logins (tasks 3.3, 3.4, 3.5)

A center can invite a guardian or a teacher to sign in. The guardian then sees only their own children; the teacher sees only the students of their batches (the scope rules from M3-01 start to apply because `teachers.user_id` is now filled).

## 1. How it works
1. **Invite (Core → Auth, signed internal API).** `POST /guardians/:id/invite` (`guardians.account.create`) and `POST /teachers/:id/invite` (`teachers.teacher.update`) read the record, then call Auth `POST /internal/auth/users`. Auth creates the login (`user_type` guardian/teacher, the tenant's own `guardian`/`teacher` role, `profile_ref_id` = the Core record id) with status `invited`, and sends the invite code through the existing `auth.otp.requested` event → Notify. The person sets a password with the existing `/auth/invite/accept`. Core then stores the account id in `user_id`.
   - **Idempotent per record:** asking again re-sends the code while the invite is pending (`resent: true`, same account); once the person has signed up Auth answers `409 ACCOUNT_ACTIVE`. A phone/email used by another account → `409 USER_EXISTS`. No phone and no email → `422`.
   - A guardian invite re-announces every existing child link, so the token's child list fills in.
2. **Link projection (Core → Auth, outbox event `guardian.link.changed`).** New handler in Auth (`identity/link-events.ts`): upserts `guardian_links` (`active = linked`), **ignores out-of-order events** (applies only when the event is newer than the row), skips guardians without a login and users of another center. An **unlink also revokes the guardian's sessions** (`LINKS_CHANGED`), so a token that still lists the child stops working at once; a new link just shows up at the next token refresh. Core's relay subscription `guardian.*` → Auth was added to `services/core/.env`, `.env.example` and `docker-compose.yml` (secret = Auth's `INTERNAL_KEYS["core"]`).
3. **Guardian self endpoints (Core).** `GET /guardian/children` and `GET /guardian/children/:id` (guardian accounts only, else 403). The link is read **live from the database** (`student_guardians` ⨝ `guardians.user_id = me`), not from the token, so an unlink works immediately even before the access token expires. Detail leaves out staff notes, the QR token and other guardians' contact details; an unlinked/unknown child → `403 GUARDIAN_NOT_LINKED`.

## 2. API docs
`docs/api/endpoints.mjs` + generator: 4 new endpoints (invite guardian, invite teacher, my children, one child) → 144 endpoints in `docs/api/API.md` and the Postman collection. The Auth internal endpoint is service-to-service only and is not part of the public reference.

## 3. Screens
- Admin panel: **Send login invite / Resend invite** on each guardian in the student panel; **Invite / Resend** and a "has login" tag on the Teachers list. Bangla + English, new error text for `ACCOUNT_ACTIVE`.
- Web app (`/guardian`): the portal lists the linked children with ID, class, status and batches.

## 4. Tests
- Auth `guardian-link.test.ts` (9): signed/unsigned internal call, invite creates the right user/role/profile link and one OTP event, re-send without duplicates, validation and clashes (same phone in another center is fine), `ACCOUNT_ACTIVE`, projection add/remove, unlink revokes sessions, out-of-order and duplicate events, other center's user ignored. Auth total 151.
- Core `people.test.ts` +6: invite flow and per-child announcements, contact/permission/404 rules, Auth refusals passed through (record untouched), teacher invite → scoped student list, guardian self endpoints incl. live unlink, other center's guardian id never reaches Auth. `isolation.test.ts` extended with the new routes. Core total 168.
- `scripts/e2e/logins.mjs [--ui]`: through the real stack (gateway → Core → Auth → Notify, code read from Notify's dev log): 29 checks. `people.mjs` now 36 checks (invite buttons).

## 5. Not done yet
- A student's own login (student invite) and the "my fees/attendance" portal data come with later milestones.
- Changing a guardian's phone after the account exists does not yet update the login's phone.
- Real SMS delivery (no provider connected); email invites need the EmailJS keys.
