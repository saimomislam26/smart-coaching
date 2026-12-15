-- The plan end date is now saved at sign-up. Give centers that registered earlier and are still waiting for approval the same:
-- a full period counted from now (fair: they have not had the benefit yet).
UPDATE tenants
   SET plan_started_at = COALESCE(plan_started_at, now()),
       plan_expires_at = now() + make_interval(days => plan_period_days)
 WHERE status = 'pending' AND plan_expires_at IS NULL AND plan_period_days IS NOT NULL;
