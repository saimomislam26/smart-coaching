# M1-03 — Password Reset (OTP), Roles & Users, Sessions (tasks 1.3, 1.4, 1.5)

All in `services/auth` (`src/identity/password.*`, `src/admin/*`). Notify got a small delivery stub.

## 1.3 Password reset & invites
| Endpoint | Behaviour |
|---|---|
| `POST /auth/password/forgot` | Always `202` — never reveals if the account exists. Creates a 6-digit code and queues `auth.otp.requested`. |
| `POST /auth/password/reset` | `{identifier, otp, new_password}`. Signs the user out everywhere. |
| `POST /auth/invite/accept` | New staff/teacher sets their first password with the invite code (valid 48 h). |
| `POST /auth/password/change` | Needs current password; keeps *this* session, signs out the others. |

Rules: code from a CSPRNG, stored only as an **HMAC hash**, valid **10 min**, **5 wrong attempts** burn it, max **5 codes per hour** per user, one use only, password policy (8+, letters+digits).
**Delivery:** the code travels in the outbox event to **Notify**, whose `otp-mock.ts` "sends" it (log line `sms.mock.sent` / `email.mock.sent`, phone masked). The code text is logged only if `MOCK_SMS_LOG_BODY=true` (dev). Real SMS/email adapters = milestone M5.
Wiring: Auth `EVENT_SUBSCRIPTIONS` → Notify `/internal/events`, secret `dev-auth-to-notify` (Notify `INTERNAL_KEYS`).

## 1.4 Roles & users (tenant-scoped, need a center login)
- `GET /auth/permissions` (grouped, no platform permissions) · `GET/POST /auth/roles` · `PATCH/DELETE /auth/roles/:id`.
- `GET/POST /auth/users` (filters: `type, role, status, q`, `page, limit`) · `GET/PATCH /auth/users/:id` · `POST …/suspend|activate|reset-password` · `PUT …/roles`.
- Safety rules (all tested):
  - **No privilege escalation:** you can only grant permissions you hold yourself (also when assigning a role — only an owner can make an owner).
  - System roles are read-only; a role in use can't be deleted; permission keys are validated (no `platform.*`, no `*`).
  - **Tenant isolation:** another center's user/role/session is answered with `404`.
  - Can't suspend yourself; the **last active owner** can't be suspended or lose the owner role.
  - Suspend/admin-reset revoke all that user's sessions immediately.
  - New staff are created *invited* (no password) and receive an invite code.
- **Design note (differs from the plan):** no Redis permission cache. Permissions are embedded in the 15-minute access token, so a role change reaches users at their next token refresh (≤ 15 min); `/auth/me` always shows fresh permissions. If instant revocation is needed later, add a Redis "perm-version" check in the gateway.
- Migration `0002`: `roles.scope` (platform | tenant) so tenant admins never see platform roles.

## 1.5 Sessions & login history
- `GET /auth/me/sessions` (marks the current device) · `DELETE /auth/me/sessions/:id` · `GET /auth/me/login-history`.
- Admin (`users.audit.read`): `GET /auth/login-history` (filters `user_id`, `success`), `GET /auth/sessions`, `DELETE /auth/sessions/:id` (also needs `users.user.update`). Own center only.

## Frontends
New `/forgot` page in **both** projects (step 1: phone/email → step 2: code + new password), linked from the sign-in forms, bn/en.

## Tests
`test/admin.test.ts` — 23 HTTP-level cases (OTP hashing/attempts/expiry/throttle/single-use, change password, role & user rules, escalation, isolation, last-owner, suspension, sessions, history). Auth service total: **82 tests** passing.

## Verified in Docker through the gateway
forgot → Notify log shows the mock SMS (masked number) → reset → old password rejected, new works; owner lists users/roles/sessions/history.

## Known follow-ups
- The OTP is briefly in the Auth outbox row; add an outbox purge job (hardening milestone).
- Branch ids in branch-scoped roles aren't validated against Core yet (Core arrives in 1.7).
- Admin UI screens for users/roles come with 1.12.
