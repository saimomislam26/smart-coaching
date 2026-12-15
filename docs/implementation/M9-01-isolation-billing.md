# M9-01 Tenant isolation over every billing route

Billing now has the same kind of route-discovering check that core and auth already had (in `services/billing/test/collect.test.ts`, "every billing route is closed to other centers"):

1. It reads the live route list from the running service (62 routes) and requires that the **only** route open without a token is the payment gateway callback (which asks the gateway before believing anything). A new open route fails the test until it is reviewed.
2. Every other route answers **401** without a token and never a server error.
3. A second center, with every fee permission, calls **every route that takes an id** using the first center's ids (invoice, payment, combined payment, discount, waiver request, fee plan, assignment, batch fee, student). Each must be refused (4xx, reads give 404), its lists must be empty, and the first center's invoice, discounts and plans must be unchanged afterwards. A new id route with no fixture fails the test with "unclassified id route", so it cannot be forgotten.

Result: billing 162/162. Notify keeps its per-controller isolation tests (inbox, delivery log, templates). Events are stamped with the center and replayed under its own context (covered by the existing event tests); reports and downloads go through the same routes checked above.
