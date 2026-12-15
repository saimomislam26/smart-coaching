-- Core: privacy requests (task 9.5). A student's family asks for a copy of the data held about the child, or for it to be erased;
-- the center decides. Erasing keeps what the law requires the center to keep (money records live in Billing) and removes the personal details.
CREATE TABLE privacy_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  student_id    uuid NOT NULL REFERENCES students(id),
  kind          text NOT NULL CHECK (kind IN ('export','delete')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','rejected')),
  note          text,
  requested_by  uuid NOT NULL,
  decided_by    uuid,
  decision_note text,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX privacy_one_open ON privacy_requests (tenant_id, student_id, kind) WHERE status = 'pending';
CREATE INDEX privacy_by_status ON privacy_requests (tenant_id, status, created_at DESC);
ALTER TABLE privacy_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON privacy_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
