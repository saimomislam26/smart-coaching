-- A new online payment provider must not need a database change (see src/payments/gateway.ts): the method of a payment is
-- cash, bank_transfer, a mobile wallet, other, or the code of any registered gateway.
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method ~ '^[a-z][a-z0-9_]{1,29}$');
ALTER TABLE gateway_transactions ALTER COLUMN provider DROP DEFAULT;
