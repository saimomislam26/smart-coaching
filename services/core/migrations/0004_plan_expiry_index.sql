-- The plan-expiry job looks for due centers every few seconds; keep that lookup cheap however many centers exist.
CREATE INDEX tenants_plan_due ON tenants (plan_expires_at) WHERE status = 'active' AND plan_expires_at IS NOT NULL;
