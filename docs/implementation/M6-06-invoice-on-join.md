# M6-06 Admission fee when a student joins

When an enrollment is approved and the batch has a one-time fee (admission, registration, exam, material, one-time), that invoice is made at once, due in 7 days. Monthly and installment-less recurring fees are left to the monthly run.

- Switch: Billing > Automatic > "When a student joins a batch, invoice its one-time fees at once" (on by default; `invoice_on_join` in `/billing/settings`, migration 0006).
- Only fees assigned during that very event are invoiced, so an invoice a center cancelled is not made again by a later change of the enrollment.
- Code: `invoiceOnJoin` in `services/billing/src/collect/invoices.service.ts`, called from `src/projections.ts`. Tests in `test/collect.test.ts`.
- API doc updated (settings endpoints). Features list updated.
