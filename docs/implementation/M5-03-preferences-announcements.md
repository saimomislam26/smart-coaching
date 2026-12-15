# M5-03 — Notification choices and batch announcements

**Task:** 5.8 done. **Date:** 2026-11-10.

## 1. What it does
- **Choices** (Settings → Notifications, owner): *email* on/off, *in-app bell* on/off, *class changes*, *announcements*, *attendance alerts* (absence, low attendance, monthly summary), plus the old SMS / fee-reminder flags. Before, only "email off" existed (and silenced everything, including the bell). Now: a kind switched off tells nobody; a channel switched off only stops that channel; both channels off sends nothing.
- **Announce to a batch**: Batches → "⋯" → Announce → title + message. It goes to the batch's approved students, their guardians and its teachers (one per person), by email and in the bell. The panel lists earlier announcements with how many people were told. With *announcements* switched off the text is saved, the owner is told nobody was notified.
- People with a login but **no email** (phone-only) now get the bell message; before, notices were skipped when nobody had an email.

## 2. How it works
- Core `tenant/notify-prefs.ts` `noticeChannels(kind)` reads `notifications.preferences` (defaults all on) and returns `{ email, in_app }` or null. `schedule.notice()` (class changes + after-class announcement) and `attendance.studentNotice()` use it and put `channels` into the notice; recipient queries now accept `email OR user_id`.
- New table `announcements` (migration 0014, RLS), `POST/GET /batches/{id}/announcements` (`academic.batch.update` / `.read`), event `announcement.batch` (new subscription pattern `announcement.*` Core → Notify in `.env`, `.env.example`, `docker-compose.yml`), audit line `announcement.sent`.
- Notify: one `fanOut()` shared by class, attendance and announcement notices (inbox if `in_app`, email if `email` and an address; the event is retried only when an email was wanted and nobody could be reached); `announcementContent()` (en/bn).
- API docs §9h and the settings description updated; `FEATURES.md`, task plan ticked.

## 3. Tests
- `core/test/announcements.test.ts` (4): recipients once each and outsiders excluded, validation / permission / center isolation, settings switches, class-change notices honor "class changes" and carry channels. Existing attendance / schedule tests changed from "email off" to "email and in-app off" (email off alone now still feeds the bell). Isolation test: new route fixture + table. Core total 267.
- `notify/test/inbox.test.ts` +4: announcement reaches inbox + email (phone-only student gets the bell), email-off, in-app-off, class and attendance follow the channels. Notify total 87.
- Browser `scripts/e2e/announce.mjs` (12): owner sends from Batches, history, student's bell, audit line, announcements off → "nobody was told", Settings shows the new choices. `inbox`, `attendance` and `schedule` re-run green.

## 4. Not done yet
Announcement to a single class (the after-class note exists on the class panel), scheduled / recurring announcements, attachments, per-person opt-out (each user choosing their own channels), SMS (MVP 2), fee-reminder wiring (billing, M6), template editor and delivery log (rest of M5).
