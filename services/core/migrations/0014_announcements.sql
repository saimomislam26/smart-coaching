-- Core: announcements to a batch (task 5.8). The text is kept so the owner can see what was sent; delivery (email + in-app) is done by Notify from the event.
CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES batches(id),
  title text NOT NULL,
  message text NOT NULL,
  recipient_count int NOT NULL DEFAULT 0,        -- students + guardians + teachers told (0 when announcements are switched off in Settings)
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX announcements_batch ON announcements (tenant_id, batch_id, created_at DESC);
ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON announcements
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
