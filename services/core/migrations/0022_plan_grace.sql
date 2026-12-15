-- Grace period after a plan ends. The platform owner sets the number of days (platform_settings.plan_grace_days); during it the center keeps working
-- with a "renew now" notice. When it is over the center is suspended, and only its owner can sign in (to renew).
CREATE TABLE platform_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO platform_settings (key, value) VALUES ('plan_grace_days', '3'::jsonb);
ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_settings_read  ON platform_settings FOR SELECT USING (true);
CREATE POLICY platform_settings_write ON platform_settings FOR ALL
  USING (current_setting('app.platform', true) = 'on') WITH CHECK (current_setting('app.platform', true) = 'on');

-- "Your plan has ended, you have N days" notice: once per period.
ALTER TABLE tenants ADD COLUMN plan_grace_notice_sent_at timestamptz;
