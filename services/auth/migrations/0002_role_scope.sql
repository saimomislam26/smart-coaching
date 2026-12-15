-- Separates platform-only roles from tenant-level roles (tenant admins must never see/assign platform roles).
ALTER TABLE roles ADD COLUMN scope text NOT NULL DEFAULT 'tenant' CHECK (scope IN ('platform','tenant'));
UPDATE roles SET scope='platform' WHERE tenant_id IS NULL AND key IN ('super_admin','platform_admin','support');
CREATE INDEX otp_codes_user ON otp_codes (user_id, purpose, created_at DESC);
