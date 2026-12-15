# M5-06 — Audit lines from Auth, and delivery-log clean-up

**Tasks:** 5.7 (done), 5.9 (done), 5.5 delivery-log part. **Date:** 2026-11-11.

## 1. What it does
- The audit log page now also shows **role changes** (role created / changed with before-and-after permissions / deleted; someone's roles changed with before / after), **user changes** (suspended, re-activated, password reset sent) and **sign-ins** (successful, and failed attempts with the reason). Two new filters: "Users and roles" and "Sign-ins". English and Bangla.
- The delivery log keeps **90 days**; older rows are removed automatically (at start and then every 24 hours).

## 2. How it works
- Auth and Core have separate databases, so Auth sends each line as an event `audit.recorded` (transactional outbox, written in the same transaction as the change — a rolled-back change leaves no line). Auth's relay gets a subscription to Core's `/internal/events` built in code from `CORE_URL` + `CORE_INTERNAL_SECRET` (the secret Auth already uses to call Core), so no new secret was needed.
- Core's handler (`audit/audit-events.ts`) writes the line to `audit_log` for that center, with the actor from the event. It accepts only action names `users.*` / `auth.*`; anything else is ignored. A replayed event does nothing (event ledger).
- Auth hooks: `admin.service.ts` (create / update / delete role, set roles, suspend / activate, admin reset) and `recordLogin` (success / failure of a known person; "choose a center" and unknown identifiers are not logged). Passwords and codes are never included.
- Delivery-log clean-up: Notify migrations 0004 + 0005 add two narrow policies (`purge_old` DELETE, `purge_old_read` SELECT) that match only rows older than 90 days and only while the clean-up sets `app.purge=on`; normal requests cannot use them. `purgeOldDeliveries()` runs from `main.ts`.
- API: no new endpoints; `GET /audit-log` description (§9g) and delivery log (§9i) updated, `API.md` regenerated.

## 3. Tests
Core 270/270 (3 new: Auth lines show with actor, unexpected actions ignored, centers stay apart), Notify 98/98 (2 new: purge across centers, nothing deletable without the switch), Auth 165/165. Browser: `audit.mjs` 15/15 (sign-in, role created / changed with before-after, failed sign-in, the two new filters).

## 4. Not covered / for later
- Template changes are not in the audit log (Notify has no link to Core's trail yet).
- Refund / waiver / payment lines come with billing (M6).
- Sign-in lines are written per attempt; there is no automatic trimming of the audit log yet.
