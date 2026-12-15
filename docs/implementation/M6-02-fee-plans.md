# M6-02 — Fee plans, special prices, price check

**Tasks:** 6.2 done; 6.14 partly. **Date:** 2026-12-08.

## 1. What it does
**Fees** page (admin panel → Money): create, edit, switch off and delete fee plans; add special prices for a class, batch, subject, teacher or branch; pick an enrolled student to see what they would be charged. Nothing is invoiced or collected yet.

## 2. How it works
- `billing/src/fees/pricing.ts` (no database): the price resolver. Highest `priority`, then the more specific rule (batch > teacher > subject > academic year > class > branch), then the cheaper price. `subject_monthly` charges each subject of the batch and adds them up. `free` / `scholarship` are always 0. Installments round down and the last part takes the remainder.
- `fees/fee-plans.service.ts` + `fee-plans.module.ts`: CRUD, replace-all special prices, preview from `enrollment_refs`. Permissions `fees.rule.*` (owner, center admin, accounts manager already have them).
- Billing now verifies sign-in tokens (`AUTH_URL` in `.env` and compose).
- API docs updated (`docs/api/API.md` §10, from `endpoints.mjs`).

## 3. Payment gateway factory (groundwork for M7)
`billing/src/payments/gateway.ts`: `PaymentGateway` (`initiate`, `verify`) and `PaymentGatewayFactory`. A provider is one class plus one `register()` call; credentials are passed in, so each center can have its own account later. Migration `0002_open_gateway_codes.sql` lets payments store any provider code. **No provider is implemented yet** and nothing calls the factory.

## 4. Tests
- `billing/test/pricing.test.ts` (resolver, installments, factory) and `fee-plans.test.ts` (API, validation, permissions, isolation). Billing total 96.
- Browser `scripts/e2e/fees.mjs` (12), run on Windows with `CHROME` set.

## 5. Not done yet
- Discounts in the preview (6.3); assigning a plan to an enrollment and creating invoices (6.4, 6.5).
- Fee changes are not written to the audit log.
- Rule targets are not checked against Core: a wrong id simply never matches.
- The screen has no academic-year price, priority or code field (API only), and its pick lists show the first 100 items.
