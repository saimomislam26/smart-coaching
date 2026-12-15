-- Core: people & enrollment (tasks 3.1). Students, guardians, teachers, enrollments (with history) and waiting lists.
-- Row-Level Security on every table; soft delete; codes unique only among live rows.
CREATE TABLE id_counters (            -- gap-free-ish running numbers for student/teacher codes (per center, kind and year)
  tenant_id uuid NOT NULL, kind text NOT NULL, year int NOT NULL, last int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, kind, year)
);

CREATE TABLE students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  student_code text NOT NULL,
  name text NOT NULL,
  phone text, email text,
  gender text CHECK (gender IN ('male','female','other')),
  date_of_birth date,
  address text, school_name text, notes text,
  branch_id uuid REFERENCES branches(id),
  class_id uuid REFERENCES classes(id),
  photo_url text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended','alumni')),
  qr_token text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX students_code ON students (tenant_id, lower(student_code)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX students_qr ON students (qr_token);
CREATE INDEX students_name_trgm ON students USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX students_phone_trgm ON students USING gin (phone public.gin_trgm_ops);
CREATE INDEX students_filter ON students (tenant_id, status, class_id, branch_id) WHERE deleted_at IS NULL;

CREATE TABLE guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL, phone text, email text, occupation text, address text,
  user_id uuid,                                  -- the Auth account, once invited (3.4)
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE INDEX guardians_phone ON guardians (tenant_id, phone) WHERE deleted_at IS NULL;

CREATE TABLE student_guardians (
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  guardian_id uuid NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  relation text NOT NULL DEFAULT 'guardian' CHECK (relation IN ('father','mother','guardian','sibling','other')),
  is_primary boolean NOT NULL DEFAULT false,
  PRIMARY KEY (student_id, guardian_id)
);
CREATE UNIQUE INDEX student_guardians_primary ON student_guardians (student_id) WHERE is_primary;

CREATE TABLE teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  teacher_code text NOT NULL,
  name text NOT NULL, phone text, email text,
  gender text CHECK (gender IN ('male','female','other')),
  qualification text, bio text,
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time','part_time','visiting')),
  joining_date date,
  user_id uuid,                                  -- the Auth account, once invited
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX teachers_code ON teachers (tenant_id, lower(teacher_code)) WHERE deleted_at IS NULL;
CREATE INDEX teachers_name_trgm ON teachers USING gin (lower(name) public.gin_trgm_ops);

CREATE TABLE teacher_subjects (
  tenant_id uuid NOT NULL,
  teacher_id uuid NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES subjects(id),
  PRIMARY KEY (teacher_id, subject_id)
);
CREATE TABLE teacher_branches (
  tenant_id uuid NOT NULL,
  teacher_id uuid NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches(id),
  PRIMARY KEY (teacher_id, branch_id)
);
CREATE TABLE teacher_availability (
  tenant_id uuid NOT NULL,
  teacher_id uuid NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL, end_time time NOT NULL,
  CHECK (end_time > start_time)
);
CREATE INDEX teacher_availability_t ON teacher_availability (teacher_id);

-- batch_teachers (0006) can now point at real teachers.
ALTER TABLE batch_teachers ADD CONSTRAINT batch_teachers_teacher_fk FOREIGN KEY (teacher_id) REFERENCES teachers(id);

CREATE TABLE enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id),
  batch_id uuid NOT NULL REFERENCES batches(id),
  kind text NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular','trial','temporary')),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','cancelled','withdrawn','transferred')),
  start_date date, end_date date,
  note text, decision_note text,
  requested_by uuid, decided_by uuid, decided_at timestamptz,
  from_enrollment_id uuid REFERENCES enrollments(id),     -- set on transfers and re-enrolments
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
-- one live (requested or approved) enrollment per student and batch
CREATE UNIQUE INDEX enrollments_live ON enrollments (student_id, batch_id) WHERE status IN ('requested','approved');
CREATE INDEX enrollments_batch ON enrollments (tenant_id, batch_id, status);
CREATE INDEX enrollments_student ON enrollments (tenant_id, student_id);

CREATE TABLE enrollment_history (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  from_status text, to_status text NOT NULL,
  actor_id uuid, note text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE waiting_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES batches(id),
  student_id uuid NOT NULL REFERENCES students(id),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','promoted','removed')),
  note text, added_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX waiting_live ON waiting_list (batch_id, student_id) WHERE status='waiting';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['id_counters','students','guardians','student_guardians','teachers','teacher_subjects','teacher_branches','teacher_availability','enrollments','enrollment_history','waiting_list'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
