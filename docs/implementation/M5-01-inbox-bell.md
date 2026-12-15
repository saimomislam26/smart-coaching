# M5-01 — In-app inbox (the bell)

**Tasks:** 5.6 done; 5.1 and 5.9 partly. **Date:** 2026-11-10.

## 1. What it does
Every class change (cancelled / moved / new teacher / announcement), absence, low-attendance and monthly-summary notice, and every plan alert now also lands in the **inbox of each person who has a login**, next to the email. A bell with an unread count sits at the top of the admin panel (center area) and the student / teacher / guardian portals. People without a login keep getting the email only.

## 2. How it works
- **Core** now puts the person's Auth `user_id` (students, guardians, teachers; `null` when not invited) into each `recipients[]` entry of the notices it already sends. No new event.
- **Auth** `POST /internal/auth/recipients` (plan alerts) also returns `user_id`.
- **Notify**: migration `0001_inbox.sql` (`notifications`: tenant, user, event, kind, title, body, link, read_at; unique per event + user; row-level security per center). The existing email handlers call `addInbox()` in the same transaction as the event ledger, so a replayed event adds nothing twice. Title/body/link are the email's headline, message and button link, so inbox and email always say the same thing in the center's language.
- **API** (through the gateway, `docs/api/API.md` §9f): `GET /notify/notifications`, `GET .../unread-count`, `POST .../{id}/read`, `POST .../read-all`. Only the caller's own messages; platform users have no inbox.
- **Screens:** `components/bell.tsx` (same file in both frontends): checks the count every 30 s while the tab is visible, dropdown with unread dot, "x min ago", "Mark all as read", "Show older" paging; full-width sheet on phones; Esc / outside click closes. English and Bangla.

## 3. Tests
- `notify/test/inbox.test.ts` (9): once per event and person, no login = skipped, own messages only, center isolation, mark one / all, foreign id = 404, paging, class and attendance events fill the inbox (also replayed). Notify total 83.
- Auth `guardian-link.test.ts` updated for `user_id`; Core schedule + attendance suites still pass (45).
- Browser: `scripts/e2e/inbox.mjs` (12): student invited, cancelled class → one message, owner's inbox separate, foreign read = 404, bell shows 1, panel lists it, mark all clears it, admin panel bell empty state.

## 4. Not done yet (rest of M5)
Templates table + editor and per-center overrides (5.4/5.5), notification log and delivery attempts / retry-DLQ views (5.3/5.5), audit log viewer (5.7), notification preferences and announcements to batches (5.8), staff-side messages for events such as new enrollment requests, a full "all notifications" page, real-time push (polling for now), SMS (MVP 2).
