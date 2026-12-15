-- Core: plan lifecycle (trial / paid plans with an exact end date, automatic suspension when it passes).
-- The end date is saved at sign-up (now + period) and shown to the platform team; NULL = never expires (e.g. the demo center, or a plan the platform team made open-ended).
ALTER TABLE tenants
  ADD COLUMN plan_period_days      int,          -- length of the chosen plan (the end date is computed from it at sign-up)
  ADD COLUMN plan_started_at       timestamptz,
  ADD COLUMN plan_reminder_sent_at timestamptz,  -- "your plan ends soon" reminder, once per period
  ADD COLUMN suspended_reason      text CHECK (suspended_reason IN ('manual','plan_expired'));

-- Payment trail for plan purchases. Provider is 'dummy' until real subscription billing (a later milestone) replaces it.
CREATE TABLE plan_payments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  plan_code   text NOT NULL,
  amount_bdt  int  NOT NULL CHECK (amount_bdt >= 0),
  period_days int  NOT NULL,
  provider    text NOT NULL,
  status      text NOT NULL CHECK (status IN ('succeeded','failed','refunded')),
  reference   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_payments_tenant ON plan_payments (tenant_id, created_at DESC);
ALTER TABLE plan_payments ENABLE ROW LEVEL SECURITY; ALTER TABLE plan_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON plan_payments
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- existing suspended centers were suspended by hand
UPDATE tenants SET suspended_reason = 'manual' WHERE status = 'suspended';
