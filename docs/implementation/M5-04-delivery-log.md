# M5-04 — Delivery log

**Tasks:** 5.5 (notification logs API) done; 5.9 partly. **Date:** 2026-11-10.

## 1. What it does
The owner gets a **Delivery log** page (admin panel → Center → Delivery log): every email a center's notices tried to send, with subject, kind (class changes / attendance / announcements / plan alerts), the masked recipient, the time and a status — **Sent**, **Failed** (with the provider's error, e.g. "EmailJS 412: Invalid grant") or **Not sent** (test address, or email sending not set up). Tiles on top count each status and double as filters; filter also by kind and dates. This answers "why did nobody get the email?" without reading server logs (the problem we hit with EmailJS earlier).

## 2. How it works
- Notify migration `0002_delivery_log.sql`: `delivery_log` (tenant, event, kind, masked recipient, subject, status, reason), row-level security per center. No message body, no full address.
- `deliver()` records every attempt through `logDelivery()` using **its own transaction**, so a failure is kept even though the event transaction rolls back and is retried (each retry adds a row). Logging never throws. Login codes and platform mail (no center) are not logged.
- API (`docs/api/API.md` §9i): `GET /notify/delivery-log` (`users.audit.read`, owner only; filters status / kind prefix / dates / paging; `counts` ignore the status filter).
- Screen `components/center/deliveries.tsx`, English and Bangla, phone friendly.

## 3. Tests
- `notify/test/inbox.test.ts` +3: sent / skipped / failed rows (masked, failure survives the rollback), filters + paging + validation + center isolation, no-tenant / no-pool is a no-op. Notify total 90.
- Browser `scripts/e2e/deliveries.mjs` (14): attempts after an announcement and a cancelled class, masking, counts, 403 without a center, bad status 422, page content, tile and kind filters, phone layout.

## 4. Not done yet
Resend / retry button, retention (old rows are never purged yet — add a 90-day cleanup), in-app and SMS attempts, platform-wide log for the platform team (login codes), the template editor and per-center overrides (rest of M5).
