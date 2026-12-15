-- Core: scheduling (tasks 4.1–4.7). Weekly schedule rules per batch and the class sessions they generate (plus one-time classes).
-- Times are stored as instants (timestamptz) and computed from the center's own time zone (default Asia/Dhaka, no daylight saving).
-- Double-booking of a teacher or a room is refused by the DATABASE itself (exclusion constraints); the application checks first to give friendly messages.
CREATE TABLE batch_schedule_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  batch_id     uuid NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  subject_id   uuid REFERENCES subjects(id),
  teacher_id   uuid REFERENCES teachers(id),
  classroom_id uuid REFERENCES classrooms(id),
  weekday      smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),          -- 0 = Sunday
  start_time   time NOT NULL,
  end_time     time NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX schedule_rules_batch ON batch_schedule_rules (tenant_id, batch_id) WHERE is_active;

CREATE TABLE class_sessions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL,
  batch_id              uuid NOT NULL REFERENCES batches(id),
  subject_id            uuid REFERENCES subjects(id),
  rule_id               uuid REFERENCES batch_schedule_rules(id) ON DELETE SET NULL,     -- NULL for one-time classes
  teacher_id            uuid REFERENCES teachers(id),
  substitute_teacher_id uuid REFERENCES teachers(id),
  classroom_id          uuid REFERENCES classrooms(id),
  mode                  text NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline','online','hybrid')),
  online_link           text,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  status                text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled','rescheduled')),
  cancel_reason         text,
  rescheduled_to_session_id uuid,
  substitute_reason     text,
  actual_start          timestamptz,
  actual_end            timestamptz,
  topic_covered         text,
  teacher_remarks       text,
  announcement          text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CONSTRAINT no_teacher_overlap EXCLUDE USING gist
    (tenant_id WITH =, COALESCE(substitute_teacher_id, teacher_id) WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status = 'scheduled' AND COALESCE(substitute_teacher_id, teacher_id) IS NOT NULL),
  CONSTRAINT no_room_overlap EXCLUDE USING gist
    (tenant_id WITH =, classroom_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status = 'scheduled' AND classroom_id IS NOT NULL)
);
-- generating the same rule for the same moment twice never creates a second session (even if the first was cancelled or moved)
CREATE UNIQUE INDEX class_sessions_rule_moment ON class_sessions (rule_id, starts_at) WHERE rule_id IS NOT NULL;
CREATE INDEX sessions_calendar ON class_sessions (tenant_id, starts_at);
CREATE INDEX sessions_batch ON class_sessions (tenant_id, batch_id, starts_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['batch_schedule_rules','class_sessions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
