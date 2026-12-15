-- Indexes for the Users list and the sign-in history list. See core/migrations/0019 for the rule.
CREATE INDEX IF NOT EXISTS users_recent ON users (tenant_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS login_history_recent ON login_history (tenant_id, created_at DESC);
