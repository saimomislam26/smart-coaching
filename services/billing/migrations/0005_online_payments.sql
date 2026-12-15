-- Online payment (step 2): each center's own gateway account. Secrets are stored encrypted by the application.
CREATE TABLE payment_gateways (
  tenant_id uuid NOT NULL,
  provider text NOT NULL,
  mode text NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox','live')),
  enabled boolean NOT NULL DEFAULT false,
  account_id text NOT NULL,                 -- the store id, shown back to the owner
  secrets_enc text NOT NULL,                -- all credentials, AES-256-GCM
  tested_at timestamptz,
  test_ok boolean,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider)
);
ALTER TABLE payment_gateways ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_gateways FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_gateways
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE INDEX gateway_transactions_payment ON gateway_transactions (tenant_id, payment_id);
