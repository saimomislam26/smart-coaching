-- Why a center is suspended. `plan_expired` lets the OWNER (only) sign in to a renewal-only session; any other reason keeps everyone out.
ALTER TABLE tenant_status ADD COLUMN IF NOT EXISTS suspended_reason text;
