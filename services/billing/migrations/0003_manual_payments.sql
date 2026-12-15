-- Manual payments (step 1 of collecting money: cash, bank, or a mobile wallet with its transaction id; no online gateway).

-- Where a center wants to be paid; shown to students and guardians next to what they owe.
CREATE TABLE payment_accounts (
  tenant_id uuid PRIMARY KEY,
  bkash text, nagad text, rocket text, bank text, instructions text,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_accounts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- A payment waiting for verification must already know which invoice it is for; allocations are written when it is accepted.
ALTER TABLE payments ADD COLUMN invoice_id uuid;
ALTER TABLE payments ADD COLUMN submitted_by uuid;
ALTER TABLE payments ADD CONSTRAINT payments_invoice_fk FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id);
CREATE INDEX payments_pending ON payments (tenant_id, created_at) WHERE status = 'pending_verification';
CREATE UNIQUE INDEX receipts_payment ON receipts (tenant_id, payment_id);
