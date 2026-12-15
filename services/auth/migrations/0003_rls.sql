-- Auth: Row-Level Security on every table that holds tenant data (defence in depth: a query that forgets
-- "WHERE tenant_id = …" can no longer leak another center's rows).
--
-- A row is visible/writable when ONE of these holds (settings are transaction-local, set only by code we control):
--   tenant   : tenant_id = app.tenant_id                     -- signed-in center staff/users, from the verified token
--   platform : tenant_id IS NULL AND app.platform = 'on'     -- platform team: only center-less rows (platform users)
--   system   : app.system = 'on'                              -- narrow pre-login/internal flows (login, refresh, OTP, provisioning, seed)
-- No setting at all → no rows (fails closed).

-- ---- tables keyed by tenant_id ----
ALTER TABLE users          ENABLE ROW LEVEL SECURITY;  ALTER TABLE users          FORCE ROW LEVEL SECURITY;
ALTER TABLE user_roles     ENABLE ROW LEVEL SECURITY;  ALTER TABLE user_roles     FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions       ENABLE ROW LEVEL SECURITY;  ALTER TABLE sessions       FORCE ROW LEVEL SECURITY;
ALTER TABLE login_history  ENABLE ROW LEVEL SECURITY;  ALTER TABLE login_history  FORCE ROW LEVEL SECURITY;
ALTER TABLE otp_codes      ENABLE ROW LEVEL SECURITY;  ALTER TABLE otp_codes      FORCE ROW LEVEL SECURITY;
ALTER TABLE guardian_links ENABLE ROW LEVEL SECURITY;  ALTER TABLE guardian_links FORCE ROW LEVEL SECURITY;
ALTER TABLE tenant_status  ENABLE ROW LEVEL SECURITY;  ALTER TABLE tenant_status  FORCE ROW LEVEL SECURITY;
ALTER TABLE roles          ENABLE ROW LEVEL SECURITY;  ALTER TABLE roles          FORCE ROW LEVEL SECURITY;
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY; ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON users
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON user_roles
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON sessions
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON login_history
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON otp_codes
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON guardian_links
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.system', true) = 'on');
CREATE POLICY tenant_isolation ON tenant_status
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.system', true) = 'on');

-- ---- roles: a center's own roles are read/write; the system role templates (tenant_id NULL, tenant-level) are READ-ONLY to centers ----
CREATE POLICY tenant_isolation ON roles
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on');
CREATE POLICY system_templates_read ON roles FOR SELECT
  USING (tenant_id IS NULL AND scope = 'tenant');

-- ---- role_permissions has no tenant_id: it follows its role ----
-- write/see everything of roles you may write; additionally READ the permissions of the visible system templates
CREATE POLICY tenant_isolation ON role_permissions
  USING      (EXISTS (SELECT 1 FROM roles r WHERE r.id = role_id AND (r.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (r.tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')))
  WITH CHECK (EXISTS (SELECT 1 FROM roles r WHERE r.id = role_id AND (r.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR (r.tenant_id IS NULL AND current_setting('app.platform', true) = 'on') OR current_setting('app.system', true) = 'on')));
CREATE POLICY system_templates_read ON role_permissions FOR SELECT
  USING (EXISTS (SELECT 1 FROM roles r WHERE r.id = role_id AND r.tenant_id IS NULL AND r.scope = 'tenant'));
-- `permissions` is the global catalog (no tenant data) and stays unrestricted.
