-- Partial refunds: part of a payment can be given back while the rest stays paid.
ALTER TABLE payments ADD COLUMN refunded_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (refunded_total >= 0);
