-- Core: attendance (tasks 4.8–4.13). Student attendance per class, correction requests, QR scans, teacher attendance and leave, alert bookkeeping.
CREATE TABLE student_attendance (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  session_id     uuid NOT NULL REFERENCES class_sessions(id),
  student_id     uuid NOT NULL REFERENCES students(id),
  status         text NOT NULL CHECK (status IN ('present','absent','late','excused','left_early')),
  method         text NOT NULL DEFAULT 'manual' CHECK (method IN ('manual','qr','teacher')),
  arrived_at     timestamptz,
  left_at        timestamptz,
  absence_reason text,
  marked_by      uuid,
  marked_at      timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, student_id)
);
CREATE INDEX attendance_student ON student_attendance (tenant_id, student_id, marked_at DESC);
CREATE INDEX attendance_session ON student_attendance (tenant_id, session_id);

-- A change after the editing window is a request that a manager approves (or not). `attendance_id` is NULL when nothing was recorded yet.
CREATE TABLE attendance_corrections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  session_id       uuid NOT NULL REFERENCES class_sessions(id),
  student_id       uuid NOT NULL REFERENCES students(id),
  attendance_id    uuid REFERENCES student_attendance(id),
  old_status       text,
  requested_status text NOT NULL CHECK (requested_status IN ('present','absent','late','excused','left_early')),
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by     uuid NOT NULL,
  decided_by       uuid,
  decided_at       timestamptz,
  decision_note    text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX corrections_one_pending ON attendance_corrections (session_id, student_id) WHERE status = 'pending';
CREATE INDEX corrections_queue ON attendance_corrections (tenant_id, status, created_at DESC);

CREATE TABLE teacher_attendance (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  teacher_id uuid NOT NULL REFERENCES teachers(id),
  work_date  date NOT NULL,
  check_in   timestamptz,
  check_out  timestamptz,
  status     text NOT NULL CHECK (status IN ('present','absent','late','leave')),
  note       text,
  marked_by  uuid,
  UNIQUE (teacher_id, work_date)
);
CREATE TABLE teacher_leaves (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  teacher_id   uuid NOT NULL REFERENCES teachers(id),
  from_date    date NOT NULL,
  to_date      date NOT NULL,
  reason       text,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid,
  decided_by   uuid,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date)
);
CREATE INDEX teacher_leaves_teacher ON teacher_leaves (tenant_id, teacher_id, from_date);

-- Low-attendance and monthly-summary emails go out once per student and period: kind = 'low' or 'monthly:YYYY-MM'.
CREATE TABLE attendance_alerts (
  tenant_id  uuid NOT NULL,
  student_id uuid NOT NULL,
  kind       text NOT NULL,
  sent_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, kind)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['student_attendance','attendance_corrections','teacher_attendance','teacher_leaves','attendance_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
