-- Notify: the in-app inbox (the bell). One row per person per event; the same event never lands twice (retries are safe).
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  user_id    uuid NOT NULL,                       -- the Auth account the message is for
  event_id   uuid,                                -- the event that caused it (idempotency)
  kind       text NOT NULL,                       -- e.g. class.cancelled, attendance.absent
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  link       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE UNIQUE INDEX notifications_once ON notifications (event_id, user_id) WHERE event_id IS NOT NULL;
CREATE INDEX notifications_inbox ON notifications (tenant_id, user_id, created_at DESC);
CREATE INDEX notifications_unread ON notifications (tenant_id, user_id) WHERE read_at IS NULL;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notifications
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
