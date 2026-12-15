# M8-01 Money dashboard and reports

Billing > **Reports** shows, for the center owner and staff:
- this month: billed, received, still to receive, overdue (and the share received); payments waiting to be checked;
- last six months, billed vs received (bars, with the figures);
- who owes and for how long (not due / 1–30 / 31–60 / over 60 days);
- received this month by way of payment; the ten biggest dues;
- downloads that open in Excel/Google Sheets: payments received in a chosen period, and everyone who owes (with guardian phone).

How it counts: "received" is completed payments by the day they were paid (reversed and failed ones are left out); "billed" is invoices not cancelled, by issue date. Everything is limited to the staff member's branches.

- Backend: `services/billing/src/collect/reports.service.ts`; routes `GET /billing/reports/overview | collections | dues`; test in `test/collect.test.ts`.
- Screen: `frontends/admin-panel/components/center/billing-reports.tsx` (CSV built in the browser; cells that start like a formula are stored as text); browser test `scripts/e2e/reports.mjs`.
- API doc updated; features list updated.

The center home page also shows a small "Money this month" card (hidden for people who may not read fees).

Not yet: PDF export, revenue by batch/subject, refunds and cash summaries, the other services' dashboards (students, attendance), role-based homes.
