-- Late fees, discounts, automatic fees and invoices, reversals (M6: parts of 6.3, 6.4, 6.5, 6.10, 6.11).

-- A fee put on a batch is remembered, so students who join the batch later get it too.
CREATE TABLE batch_fees (
  tenant_id uuid NOT NULL, batch_id uuid NOT NULL, fee_plan_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, batch_id, fee_plan_id),
  FOREIGN KEY (tenant_id, fee_plan_id) REFERENCES fee_plans (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE billing_settings (
  tenant_id uuid PRIMARY KEY,
  auto_invoice boolean NOT NULL DEFAULT false,
  invoice_day smallint NOT NULL DEFAULT 1 CHECK (invoice_day BETWEEN 1 AND 28),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE invoices ADD COLUMN overdue_notified_at timestamptz;
CREATE UNIQUE INDEX student_discounts_once ON student_discounts (tenant_id, student_id, discount_rule_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['batch_fees','billing_settings']
  LOOP
    EXECUTE format('ALTER TABLE {{schema}}.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE {{schema}}.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON {{schema}}.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- The hourly job needs to know which centers bill at all: it may read this one table's rows (nothing else) across centers.
CREATE POLICY job_read ON billing_settings FOR SELECT USING (current_setting('app.billing_job', true) = 'on');
