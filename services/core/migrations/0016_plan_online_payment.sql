-- A center renews or changes its plan by paying the platform through SSLCommerz (the platform's own account).
-- plan_payments already records every plan payment; it now also records attempts that are still open.
ALTER TABLE plan_payments DROP CONSTRAINT IF EXISTS plan_payments_status_check;
ALTER TABLE plan_payments ADD CONSTRAINT plan_payments_status_check CHECK (status IN ('initiated','succeeded','failed','cancelled','refunded','needs_check'));
ALTER TABLE plan_payments ADD COLUMN IF NOT EXISTS mode text;
ALTER TABLE plan_payments ADD COLUMN IF NOT EXISTS validation jsonb;
ALTER TABLE plan_payments ADD COLUMN IF NOT EXISTS note text;
ALTER TABLE plan_payments ADD COLUMN IF NOT EXISTS paid_by uuid;
ALTER TABLE plan_payments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS plan_payments_reference ON plan_payments (reference);
-- the platform's own jobs (payment check, renewal) read and settle plan payments across centers
DROP POLICY IF EXISTS platform_access ON plan_payments;
CREATE POLICY platform_access ON plan_payments USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');
