# M6-04 — Reversals, discounts, late fees, automatic billing, fee messages

**Tasks:** 6.10 done; 6.3, 6.4, 6.5, 6.7, 6.11, 6.14 partly. **Date:** 2026-12-08.

## 1. What it does (admin panel → Invoices & payments)
- **To check → Recent payments:** *Entered by mistake* or *Money returned* takes a whole payment back.
- **Invoices → Forgive:** lowers what is still open.
- **Discounts:** scholarship / special (chosen students) and sibling (automatic).
- **Who pays:** a fee put on a batch follows students who join later; leavers stop being billed.
- **Automatic:** create each month's invoices on a chosen day; *Run now* does the hourly work at once.
- Late fees come from the fee plan (flat, percent, per day, after the grace days).
- Students and guardians get fee messages (bell and email). Money actions appear in the audit log.

## 2. How it works
- Billing migration `0004_extras.sql` (batch_fees, billing_settings).
- A mistake frees the transaction ID; a refund keeps it reserved. Corrections are opposite ledger entries.
- Discounts apply to tuition on invoices made afterwards; combinable ones add up, otherwise the best one wins.
- Flat and percent late fees are added once; per-day grows up to the size of the fee. Nothing is added while a payment covering the balance waits to be checked.
- The hourly job is a timer in the billing service. Every step is safe to repeat.
- Messages: billing → `fees.*` → core (adds recipients, respects Settings → Notifications → fee messages) → `fees.notice` → notify. Audit: billing → `audit.recorded` → core.
- New settings: billing `EVENT_SUBSCRIPTIONS`, core `INTERNAL_KEYS["billing"]` and a `fees.notice` subscription to notify.
- API docs updated (`docs/api/API.md` §12).

## 3. Tests
- Billing 118, core 274, notify 98.
- Browser `scripts/e2e/billing.mjs` (32 checks, including messages and audit lines), `fees.mjs` (12).

- Follow-up the same day: approving a reported payment opens its receipt, and the money screens ask in the app's own dialog (`components/ui/dialog.tsx`) instead of the browser's. Browser billing test now 35 checks. The other admin pages (24 places) followed: the box is now mounted once in the root layout (`confirmAction` / `ask`), and the older browser tests answer it. Enrollment reject / withdraw ask for the optional note in the same box, and closing it now stops the action (before, closing the note prompt still carried it out).

## 4. Not done
- No partial refunds, no request-then-approve step for refunds and waivers.
- No promo codes; discount validity dates are API only.
- Admission / registration fees are not invoiced automatically at enrollment.
- After a mid-month move to a batch with a *different* fee plan, that month is billed under both: check and cancel one.
- Fee message wording cannot be edited by the center; SMS is not connected.
- Automatic billing does not check whether the center is suspended.
- No server-made PDFs (6.12), no financial reports, no online payment.
