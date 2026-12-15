-- Batches that were cancelled, completed or deleted before this release still held their weekly classes and upcoming classes, so their teachers/rooms looked booked.
-- Tables are row-level-secured per center, so the fix runs once per center.
DO $$
DECLARE t uuid;
BEGIN
  PERFORM set_config('app.platform', 'on', true);
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE batch_schedule_rules r SET is_active = false, updated_at = now()
      FROM batches b WHERE b.id = r.batch_id AND r.is_active AND (b.status IN ('cancelled','completed') OR b.deleted_at IS NOT NULL);
    UPDATE class_sessions s SET status = 'cancelled', cancel_reason = 'Batch closed', updated_at = now()
      FROM batches b WHERE b.id = s.batch_id AND s.status = 'scheduled' AND s.starts_at > now() AND (b.status IN ('cancelled','completed') OR b.deleted_at IS NOT NULL);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true); PERFORM set_config('app.platform', 'off', true);
END $$;
