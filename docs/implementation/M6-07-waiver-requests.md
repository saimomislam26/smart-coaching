# M6-07 Forgive requests (request, then approve)

A staff member with invoice-edit rights can ask to forgive part of an invoice ("Ask to forgive" on the invoice row). Nothing changes until a different person with approval rights approves it in Billing > Forgive requests, or refuses it with a reason. Nobody can approve their own request (they can withdraw it). The invoice may have been paid since: approval re-checks the open amount.

- Forgiving directly (people with approval rights) still works as before; approval applies the same waiver (invoice total, installments, ledger, audit line with the request id).
- Backend: `requestWaiver / waiverRequests / approveWaiver / rejectWaiver` in `services/billing/src/collect/invoices.service.ts`; migration 0007 (decision note + time); tests in `test/collect.test.ts`.
- Screen: `frontends/admin-panel/components/center/billing-waivers.tsx`. API doc and features list updated.
- Not yet: partial refunds, and a per-center switch that forces every waiver through a request.
