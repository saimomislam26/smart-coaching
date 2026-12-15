-- Indexes for the invoice / payment lists and the family's own fee page. See core/migrations/0019 for the rule.
CREATE INDEX IF NOT EXISTS invoices_recent ON invoices (tenant_id, created_at DESC, invoice_no DESC);
-- a family's open invoices, in the order the fee page shows them
CREATE INDEX IF NOT EXISTS invoices_by_student_open ON invoices (student_id, due_date, invoice_no) WHERE status NOT IN ('void', 'paid');
CREATE INDEX IF NOT EXISTS payments_recent ON payments (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_by_student ON payments (student_id, created_at DESC);
