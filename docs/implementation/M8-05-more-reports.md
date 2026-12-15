# M8-05 Revenue and cash reports

- Billing: `GET /billing/reports/revenue?by=batch|subject`, `GET /billing/reports/cash`, `POST /billing/reports/exported` (audit line `fees.report.exported`). Same date rule as the older reports (up to about a year); branch-scoped staff see their own branches only; students and guardians get 403.
- Revenue counts invoices issued in the dates (not voided): billed, discounts, forgiven, net and paid so far. Billing keeps no batch or subject names, so the API returns ids and the admin page looks the names up from Core. One-off invoices (no batch) appear as "Other". A subject-based invoice is split equally between its subjects, so subject totals add up to the batch totals.
- Cash summary: received and returned by way, net, and the discounts / forgiven of the same invoices. Refunds come from the refund records (so partial refunds and the way they were given back show correctly).
- Admin: Invoices & payments > Reports > "Revenue and cash reports": pick dates, open a report, **Excel** (made in the browser) or **Print / PDF** (the browser's Save as PDF keeps Bangla correct). The download notes itself in the activity log. Tests: billing 159 (one new), `scripts/e2e/morereports.mjs`.
- Not done: server-made PDF files (see the stored-PDF gap), a per-student ledger statement as its own report.
