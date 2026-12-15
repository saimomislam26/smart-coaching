# M6-03 — Invoices, manual payments, verification, receipts

**Tasks:** 6.15 done; 6.5, 6.7, 6.8, 6.9, 6.13, 6.14 partly. **Date:** 2026-12-08.

## 1. What it does
Collecting fees without an online gateway: money goes straight to the center.
- Admin panel → **Invoices & payments**: *Who pays* (put a fee plan on a batch), *Invoices* (create a month's invoices, take a payment, cancel), *To check* (approve / reject), *Where to pay* (bKash, Nagad, Rocket, bank).
- Student and guardian portal → **Fees**: dues, where to send the money, report a payment with its transaction ID, receipts.

## 2. How it works
- Billing migration `0003_manual_payments.sql`; code in `billing/src/collect/`.
- Invoices are safe to create again (check + the unique index per period, one run at a time per center).
- A payment locks its invoice; waiting amounts count against what is open, so an invoice cannot be over-paid. `idempotency_key` and the unique transaction ID stop doubles.
- Accepting a payment writes the allocation, the invoice balance, installments (oldest first), a balanced ledger pair and a receipt number.
- Students and guardians carry `fees.*.read` permissions, so every center-wide endpoint also requires a **staff** account.
- API docs updated (`docs/api/API.md` §11).

## 3. Tests
- `billing/test/collect.test.ts` (11). Billing total 107.
- Browser `scripts/e2e/billing.mjs` (19): the whole path from setting up to both receipts. `fees.mjs` (12) re-run.
- `scripts/e2e/cleanup.sh` now also removes the billing rows of throw-away centers.

## 4. Not done yet
- **A payment accepted by mistake cannot be undone** (refunds and reversals are 6.11).
- Fee plans are not put on students automatically at enrollment, and after a transfer the new batch must be given the fee again (6.4).
- No scheduled invoice job, late fees are not added (6.5, 6.10), no discounts (6.3).
- No notices about invoices or payments, and no audit-log lines for them.
- Receipts are printed by the browser, not server PDFs; invoice numbers use a fixed format, not the center's setting.
- Screens show the first 100 invoices / assignments.
