-- Billing & payments (M6, task 6.1). Design: docs/04-ER-DIAGRAM-AND-DB-SCHEMA.md §6.
-- Differences from the design, on purpose: (1) references inside this database are (tenant_id, id) pairs, because foreign keys are not
-- filtered by row-level security; (2) a batch can teach several subjects, so enrollment_refs has subject_ids; (3) the ledger is made
-- append-only by a trigger (the app role owns the tables, so REVOKE alone would not be enough).

-- ============ local copies built from core events (no cross-database access) ============
CREATE TABLE student_refs (
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, student_code text, full_name text NOT NULL,
  phone text, primary_guardian_phone text, sibling_group_key text,
  branch_id uuid, class_id uuid,
  status text, deleted boolean NOT NULL DEFAULT false,
  source_at timestamptz NOT NULL,                      -- when core read this state; older deliveries are ignored
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);
CREATE INDEX student_refs_siblings ON student_refs (tenant_id, sibling_group_key) WHERE sibling_group_key IS NOT NULL AND NOT deleted;

CREATE TABLE enrollment_refs (
  tenant_id uuid NOT NULL, enrollment_id uuid NOT NULL, student_id uuid NOT NULL,
  batch_id uuid, subject_ids uuid[] NOT NULL DEFAULT '{}', class_id uuid, session_id uuid, teacher_id uuid, branch_id uuid,
  enrollment_kind text, status text, start_date date, end_date date, package_code text,
  source_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, enrollment_id)
);
CREATE INDEX enrollment_refs_student ON enrollment_refs (tenant_id, student_id);

-- ============ fee configuration ============
CREATE TABLE fee_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL, code text,
  model text NOT NULL CHECK (model IN ('monthly','per_class','subject_monthly','batch_monthly','one_time','installment','admission','registration','exam','material','custom','free','scholarship')),
  amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly','one_time','per_session','custom')),
  due_day smallint CHECK (due_day BETWEEN 1 AND 28),
  grace_days int NOT NULL DEFAULT 0 CHECK (grace_days >= 0),
  late_fee_type text NOT NULL DEFAULT 'none' CHECK (late_fee_type IN ('none','flat','percent','per_day')),
  late_fee_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (late_fee_value >= 0),
  installment_template jsonb,
  config jsonb NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX fee_plans_name ON fee_plans (tenant_id, lower(name)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX fee_plans_code ON fee_plans (tenant_id, lower(code)) WHERE deleted_at IS NULL AND code IS NOT NULL;

CREATE TABLE fee_plan_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, fee_plan_id uuid NOT NULL,
  class_id uuid, subject_id uuid, batch_id uuid, teacher_id uuid, session_id uuid, branch_id uuid,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0), priority int NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id, fee_plan_id) REFERENCES fee_plans (tenant_id, id) ON DELETE CASCADE,
  CHECK (num_nonnulls(class_id, subject_id, batch_id, teacher_id, session_id, branch_id) > 0)
);
CREATE INDEX fee_plan_rules_plan ON fee_plan_rules (tenant_id, fee_plan_id);

CREATE TABLE discount_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('student','sibling','scholarship','promo','custom')),
  value_type text NOT NULL CHECK (value_type IN ('flat','percent')),
  value numeric(12,2) NOT NULL CHECK (value >= 0 AND (value_type <> 'percent' OR value <= 100)),
  applies_to jsonb NOT NULL DEFAULT '{}',
  priority int NOT NULL DEFAULT 0, stackable boolean NOT NULL DEFAULT false,
  valid_from date, valid_to date, promo_code text, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, id)
);
CREATE TABLE student_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, discount_rule_id uuid NOT NULL,
  valid_from date, valid_to date, approved_by uuid, note text, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, discount_rule_id) REFERENCES discount_rules (tenant_id, id)
);
CREATE INDEX student_discounts_student ON student_discounts (tenant_id, student_id);

CREATE TABLE fee_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, enrollment_id uuid NOT NULL, fee_plan_id uuid NOT NULL,
  base_amount numeric(12,2) NOT NULL CHECK (base_amount >= 0),          -- price snapshot at assignment time
  start_date date NOT NULL, end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, fee_plan_id) REFERENCES fee_plans (tenant_id, id)
);
CREATE INDEX fee_assign_enrollment ON fee_assignments (tenant_id, enrollment_id);

-- ============ invoicing ============
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_no text NOT NULL, student_id uuid NOT NULL, fee_assignment_id uuid,
  period_start date, period_end date,
  issue_date date NOT NULL DEFAULT current_date, due_date date NOT NULL,
  subtotal numeric(12,2) NOT NULL CHECK (subtotal >= 0),
  discount_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  late_fee_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (late_fee_total >= 0),
  waiver_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (waiver_total >= 0),
  total numeric(12,2) NOT NULL CHECK (total >= 0),
  paid_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_total >= 0),
  balance numeric(12,2) GENERATED ALWAYS AS (total - paid_total) STORED,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('draft','issued','partially_paid','paid','overdue','cancelled','void')),
  pdf_file_id uuid, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_no), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, fee_assignment_id) REFERENCES fee_assignments (tenant_id, id)
);
CREATE UNIQUE INDEX invoices_no_dup_period ON invoices (tenant_id, fee_assignment_id, period_start) WHERE status <> 'void' AND fee_assignment_id IS NOT NULL;
CREATE INDEX invoices_student ON invoices (tenant_id, student_id, status);
CREATE INDEX invoices_due ON invoices (tenant_id, due_date) WHERE status IN ('issued','partially_paid','overdue');

CREATE TABLE invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('fee','admission','registration','exam','material','custom','discount','late_fee','waiver','adjustment')),
  description text NOT NULL, quantity numeric(8,2) NOT NULL DEFAULT 1, unit_amount numeric(12,2) NOT NULL, amount numeric(12,2) NOT NULL,
  ref_type text, ref_id uuid,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX invoice_items_invoice ON invoice_items (tenant_id, invoice_id);

CREATE TABLE installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL,
  seq int NOT NULL, amount numeric(12,2) NOT NULL CHECK (amount >= 0), due_date date NOT NULL,
  paid_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','paid','overdue')),
  UNIQUE (invoice_id, seq), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);

-- ============ payments ============
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_no text NOT NULL, student_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','bank_transfer','bkash','nagad','rocket','sslcommerz','other')),
  channel text NOT NULL CHECK (channel IN ('counter','online','manual_mobile_wallet')),
  status text NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('initiated','pending_verification','completed','failed','cancelled','refunded','partially_refunded')),
  transaction_ref text, payer_phone text, paid_at timestamptz, received_by uuid,
  verified_by uuid, verified_at timestamptz, verification_note text, idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, payment_no), UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX payments_idem ON payments (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX payments_trxref ON payments (tenant_id, method, transaction_ref) WHERE transaction_ref IS NOT NULL AND status NOT IN ('failed','cancelled');
CREATE INDEX payments_student ON payments (tenant_id, student_id, created_at DESC);

CREATE TABLE payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL, invoice_id uuid NOT NULL, installment_id uuid,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id),
  FOREIGN KEY (tenant_id, installment_id) REFERENCES installments (tenant_id, id)
);
CREATE INDEX payment_allocations_invoice ON payment_allocations (tenant_id, invoice_id);

CREATE TABLE gateway_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'sslcommerz', tran_id text NOT NULL UNIQUE,
  session_key text, val_id text, bank_tran_id text, card_type text,
  amount numeric(12,2) NOT NULL, currency text NOT NULL DEFAULT 'BDT',
  status text NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','validated','failed','cancelled','risk')),
  request_payload jsonb, ipn_payload jsonb, validation_payload jsonb,
  ipn_received_at timestamptz, validated_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id)
);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0), reason text NOT NULL, method text NOT NULL,
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected','completed')),
  requested_by uuid NOT NULL, approved_by uuid, processed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id)
);
CREATE TABLE waivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0), reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected')),
  requested_by uuid NOT NULL, approved_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id)
);
CREATE TABLE approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('refund','waiver','payment_verification','invoice_void','export')),
  subject_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid NOT NULL, decided_by uuid, decided_at timestamptz, note text, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, receipt_no text NOT NULL, payment_id uuid NOT NULL,
  pdf_file_id uuid, issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, receipt_no),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id)
);

-- ============ ledger (append-only; a correction is a new reversing entry) ============
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL, entry_date timestamptz NOT NULL DEFAULT now(),
  account text NOT NULL CHECK (account IN ('receivable','cash','bank','mobile_wallet','gateway_clearing','discount','waiver','late_fee_income','refund','revenue')),
  direction text NOT NULL CHECK (direction IN ('debit','credit')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  student_id uuid, invoice_id uuid, payment_id uuid, refund_id uuid,
  reverses_entry_id bigint, memo text, created_by uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, reverses_entry_id) REFERENCES ledger_entries (tenant_id, id)
);
CREATE INDEX ledger_tenant_date ON ledger_entries (tenant_id, entry_date);
CREATE FUNCTION {{schema}}.ledger_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: post a reversing entry instead';
END $$;
CREATE TRIGGER ledger_no_change BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.ledger_is_append_only();

CREATE TABLE number_sequences (
  tenant_id uuid NOT NULL, kind text NOT NULL, year int NOT NULL, last_value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, kind, year)
);

-- ============ tenant isolation on every table above ============
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['student_refs','enrollment_refs','fee_plans','fee_plan_rules','discount_rules','student_discounts','fee_assignments',
    'invoices','invoice_items','installments','payments','payment_allocations','gateway_transactions','refunds','waivers','approval_requests',
    'receipts','ledger_entries','number_sequences']
  LOOP
    EXECUTE format('ALTER TABLE {{schema}}.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE {{schema}}.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON {{schema}}.%I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
