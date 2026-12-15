-- Core: the plan catalog now lives in the database so the platform team can change prices, numbers and included abilities without a release.
-- `limits` keys: max_active_students, max_teachers, max_active_batches, max_branches, max_import_rows (missing or null = unlimited).
-- `features`: portal_logins, waiting_list, bulk_actions, export_csv, priority_support (the platform team switches them on or off per plan).
-- A plan that is not `is_active` is hidden from sign-up; centers already on it keep it. Everyone may READ plans; only platform-level code may change them.
CREATE TABLE plans (
  code            text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_-]{1,29}$'),
  name            text NOT NULL,
  name_bn         text,
  description     text,
  description_bn  text,
  price_bdt       int  NOT NULL DEFAULT 0 CHECK (price_bdt >= 0),
  period_days     int  NOT NULL CHECK (period_days BETWEEN 1 AND 3660),
  limits          jsonb NOT NULL DEFAULT '{}',
  features        text[] NOT NULL DEFAULT '{}',
  is_active       boolean NOT NULL DEFAULT true,
  sort_order      int NOT NULL DEFAULT 100,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
-- Seed (dummy but realistic; prices are suggestions until the owner confirms them). The platform team edits these from the admin panel.
INSERT INTO plans (code, name, name_bn, description, description_bn, price_bdt, period_days, limits, features, is_active, sort_order) VALUES
 ('trial',    'Free trial', 'ফ্রি ট্রায়াল', 'Try everything for 14 days, with small numbers', 'সব চালিয়ে দেখুন ১৪ দিন, সীমিত সংখ্যায়', 0, 14,
   '{"max_active_students":30,"max_teachers":3,"max_active_batches":3,"max_branches":2,"max_import_rows":100}', ARRAY['portal_logins','waiting_list','bulk_actions','export_csv'], true, 10),
 ('basic',    'Basic', 'বেসিক', 'For solo tutors and small centers', 'একক শিক্ষক ও ছোট সেন্টারের জন্য', 500, 30,
   '{"max_active_students":100,"max_teachers":5,"max_active_batches":10,"max_branches":1,"max_import_rows":500}', ARRAY['portal_logins'], true, 20),
 ('standard', 'Standard', 'স্ট্যান্ডার্ড', 'For growing centers', 'বাড়তে থাকা সেন্টারের জন্য', 1500, 30,
   '{"max_active_students":400,"max_teachers":20,"max_active_batches":30,"max_branches":3,"max_import_rows":5000}', ARRAY['portal_logins','waiting_list','bulk_actions','export_csv'], true, 30),
 ('premium',  'Premium', 'প্রিমিয়াম', 'For large and multi-branch institutes — no limits, priority support', 'বড় ও বহু-শাখার প্রতিষ্ঠানের জন্য — কোনো সীমা নেই, অগ্রাধিকার সহায়তা', 3000, 30,
   '{"max_active_students":null,"max_teachers":null,"max_active_batches":null,"max_branches":null,"max_import_rows":10000}', ARRAY['portal_logins','waiting_list','bulk_actions','export_csv','priority_support'], true, 40),
 -- a retired plan, kept only for centers that still use it (hidden from sign-up)
 ('legacy',   'Legacy Starter', 'লেগেসি স্টার্টার', 'Old starter plan (no longer offered)', 'পুরোনো স্টার্টার প্ল্যান (আর দেওয়া হয় না)', 300, 30,
   '{"max_active_students":60,"max_teachers":3,"max_active_batches":6,"max_branches":1,"max_import_rows":200}', ARRAY['portal_logins'], false, 90);

-- RLS comes AFTER the seed (the seed runs as the application role, without platform scope)
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE plans FORCE ROW LEVEL SECURITY;
CREATE POLICY plans_read  ON plans FOR SELECT USING (true);
CREATE POLICY plans_write ON plans FOR ALL
  USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');

-- Import jobs remember whether the uploader was the center owner (staff get neutral plan messages in the report, the owner gets the details).
ALTER TABLE import_jobs ADD COLUMN by_owner boolean NOT NULL DEFAULT false;

-- "Usage almost full" alerts are sent at most once a week per center and resource (and again after usage dropped below 80%).
CREATE TABLE plan_usage_alerts (
  tenant_id uuid NOT NULL,
  resource  text NOT NULL,
  level     text NOT NULL CHECK (level IN ('high','full')),
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, resource)
);
ALTER TABLE plan_usage_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_usage_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON plan_usage_alerts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
