-- One payment of money that covers several invoices of one student: it is stored as one row per invoice, tied together by group_id.
ALTER TABLE payments ADD COLUMN group_id uuid, ADD COLUMN group_seq int NOT NULL DEFAULT 1;
CREATE INDEX payments_group ON payments (tenant_id, group_id) WHERE group_id IS NOT NULL;
-- a transaction id is used once per payment: the parts of one group share it, so only the first part is held to that rule
DROP INDEX payments_trxref;
CREATE UNIQUE INDEX payments_trxref ON payments (tenant_id, method, transaction_ref) WHERE transaction_ref IS NOT NULL AND status NOT IN ('failed','cancelled') AND group_seq = 1;
