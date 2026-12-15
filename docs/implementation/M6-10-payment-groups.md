# M6-10 One payment for several invoices

Billing > **Pay several**: search a student, tick the open invoices, enter what was received (default: the total of the ticked ones), method and transaction id. The money is spread over the invoices, oldest due date first.

How it is stored: one payment row per invoice (so invoices, receipts, ledger entries, reversals and reports work exactly as before), tied by `group_id` / `group_seq` (migration 0008). The transaction id is stored on every part but only the first is held to "used once". Accept / refuse / take back act on the whole group; the pending list and the take-back dialogs say "part of a combined payment". A combined receipt (`GET /payments/groups/:id/receipt`) prints on one page.

Safety: more than the invoices owe → nothing recorded; the same `idempotency_key` (button pressed twice, even at the same moment) returns the first result (advisory lock); staff only; branch limits apply; the ledger stays balanced (tests check debits = credits and ledger receivable = open invoice balances).

- Backend: `recordGroup / verifyGroup / rejectGroup / reverseGroup / groupReceipt` in `payments.service.ts`; 6 new tests in `test/collect.test.ts`.
- Screen: `billing-grouppay.tsx`, `printGroupReceipt` in `lib/print-invoice.ts`; browser test `scripts/e2e/grouppay.mjs`.
- Not yet: a family reporting one payment for several invoices from the portal (they report per invoice); online (SSLCommerz) payment of several invoices; partial refund of one part.
