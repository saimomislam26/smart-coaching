# M6-13 Price check (discount preview)

- `GET /billing/students/:id/fee-preview` (staff) and `GET /billing/me/fee-preview?student_id=` (family) work out what a student would pay for the current month: every active monthly or one-time fee of an approved enrollment, the discounts the invoice run would give (same `applyDiscounts` / `discountsFor` code, so promo codes, student, scholarship and sibling discounts, stacking and dates all count), and the total. Fees already invoiced this month are shown as "already billed" and left out of the total. Nothing is written.
- Staff: "Price check" box under the Discounts tab (find a student, see lines, discounts and total). Family: a "Next bill for {name}: ৳…" line on the fees page that updates when a promo code is entered.
- Scope: staff see their branches' students; a family only its own children (another child gives 404).
- Code: `preview` in `setup.service.ts`, `billing-preview.tsx` (admin), `fees-panel.tsx` (web). Test: "seeing the price before the invoice" (billing 158/158); browser: `scripts/e2e/preview.mjs`, `promo.mjs`.
- Not yet: previewing a different month, or what a fee plan would cost a student not yet assigned to it.
