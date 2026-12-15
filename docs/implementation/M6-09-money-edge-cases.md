# M6-09 Money edge-case tests (task 6.16)

Tests only (`services/billing/test/collect.test.ts`, "money edge cases"); no behaviour changed. All passed on the first run.

Covered
- Percent discounts round to whole paisa and never exceed the fee (500 random cases + fixed cases such as 10% of 333.33).
- Amounts with more than 2 decimals, zero, negative, exponent or text are refused; 0.01 works; 0.01 + 999.99 settles an invoice exactly; ten payments of 0.10 plus three of 33.33 add up exactly.
- Taking back one of two payments (refund / mistake) leaves the other and reopens the right amount; the invoice can be paid again but never over.
- A waiver after a partial payment settles the invoice; nothing is payable or forgivable after that.
- Four payments of 600 on a 1000 invoice at the same moment: exactly one is accepted.
- A payment, a waiver and the hourly job at the same moment keep paid + balance = total.
- A payment waiting for a check holds its amount; accepting it keeps the books sound.
- After every step the ledger is checked: debits and credits cancel out, and the receivable account equals the open balances of all invoices.

Not built, so not tested
- Proration of a student who joins in the middle of a month (the monthly fee is billed in full).
- Partial refunds (a payment is taken back whole).
