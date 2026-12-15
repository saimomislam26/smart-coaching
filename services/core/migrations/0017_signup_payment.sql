-- Paying for the plan while signing up (SSLCommerz, the platform's own account), and everything the gateway tells us about a payment.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS signup_payment_due boolean NOT NULL DEFAULT false;   -- true from sign-up until the first plan payment succeeds
ALTER TABLE plan_payments
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'renewal' CHECK (purpose IN ('signup','renewal','change')),
  ADD COLUMN IF NOT EXISTS val_id text,                -- SSLCommerz validation id
  ADD COLUMN IF NOT EXISTS bank_tran_id text,          -- the bank's / wallet's own transaction id
  ADD COLUMN IF NOT EXISTS gateway_status text,        -- VALID, VALIDATED, FAILED ...
  ADD COLUMN IF NOT EXISTS card_type text,             -- e.g. VISA-Dutch Bangla, bKash
  ADD COLUMN IF NOT EXISTS card_brand text,
  ADD COLUMN IF NOT EXISTS card_issuer text,
  ADD COLUMN IF NOT EXISTS card_issuer_country text,
  ADD COLUMN IF NOT EXISTS store_amount numeric(12,2), -- what the platform receives after the gateway's fee
  ADD COLUMN IF NOT EXISTS currency text,
  ADD COLUMN IF NOT EXISTS risk_level text,
  ADD COLUMN IF NOT EXISTS gateway_tran_date text,
  ADD COLUMN IF NOT EXISTS payer_name text,
  ADD COLUMN IF NOT EXISTS payer_phone text,
  ADD COLUMN IF NOT EXISTS payer_email text,
  ADD COLUMN IF NOT EXISTS session_key text,          -- SSLCommerz session id
  ADD COLUMN IF NOT EXISTS callback jsonb,             -- what the browser / notification posted last (card numbers removed); never believed, kept for support
  ADD COLUMN IF NOT EXISTS paid_at timestamptz;
CREATE INDEX IF NOT EXISTS plan_payments_tenant ON plan_payments (tenant_id, created_at DESC);
