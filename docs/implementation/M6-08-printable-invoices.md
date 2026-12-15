# M6-08 Printable invoices

Receipts could already be printed. Now an invoice can too: "Print invoice" on each invoice (admin Billing) and on the family's fees page opens a clean page with the center name, student, dates, every line (fee, discounts, late fee, forgiven amount), total / paid / balance, a PAID mark, and the payments received. The browser's "Save as PDF" makes the file, so Bangla text stays correct (same approach as the attendance export; no PDF library or server-side Chromium).

- Backend: `GET /billing/invoices/:id` (staff) and `GET /billing/me/invoices/:id` (family, own children only, not cancelled) — `detail` in `invoices.service.ts`; test in `test/collect.test.ts`.
- Screens: `lib/print-invoice.ts` (copied in admin-panel and web-app), buttons in `billing.tsx` and `fees-panel.tsx`; browser test `scripts/e2e/print-invoice.mjs`.
- Not yet: a stored PDF file kept on the server (task 6.12 asks for HTML→PDF with Chromium + MinIO), emailing the PDF.
