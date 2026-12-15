-- Index review (M9-04). Rule: an index must serve a query that exists today, and must not be covered by another index.

-- Redundant: payments_student (tenant_id, student_id, created_at DESC) already covers this one.
DROP INDEX IF EXISTS payments_by_student;
-- Redundant: it is the front of student_discounts_once (tenant_id, student_id, discount_rule_id).
DROP INDEX IF EXISTS student_discounts_student;

-- Billing search boxes (invoices, payments, dues) find a student by name / code and an invoice by number with  lower(col) LIKE '%text%'.
CREATE INDEX IF NOT EXISTS student_refs_name_trgm ON student_refs USING gin (lower(full_name) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS student_refs_code_trgm ON student_refs USING gin (lower(student_code) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS invoices_no_trgm ON invoices USING gin (lower(invoice_no) public.gin_trgm_ops);
