-- Notify: delivery log — one row per email attempt for a center's notices (sent / failed / skipped), so the owner can see why something did not arrive.
-- Addresses are stored masked (a***@x.com); no message body is kept. Rows are written outside the event transaction so a failure is still recorded when the event rolls back.
CREATE TABLE delivery_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  event_id   uuid,
  kind       text NOT NULL,                 -- class.cancelled, attendance.absent, announcement.batch, plan.notice, ...
  channel    text NOT NULL DEFAULT 'email',
  recipient  text NOT NULL,                 -- masked
  subject    text NOT NULL DEFAULT '',
  status     text NOT NULL CHECK (status IN ('sent','failed','skipped')),
  reason     text,                          -- failure text, or why it was skipped
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_log_tenant ON delivery_log (tenant_id, created_at DESC);
CREATE INDEX delivery_log_status ON delivery_log (tenant_id, status, created_at DESC);
ALTER TABLE delivery_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON delivery_log
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
