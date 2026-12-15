-- Core: academic structure (task 2.1). Levels → classes → subjects → batches. Every table is isolated by Row-Level Security.
-- Deleting is soft (deleted_at) so history stays readable; names/codes are unique only among live rows.
CREATE TABLE education_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX education_levels_name ON education_levels (tenant_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE groups (            -- Science / Commerce / Humanities
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX groups_name ON groups (tenant_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  code text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX subjects_name ON subjects (tenant_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  level_id uuid REFERENCES education_levels(id),
  name text NOT NULL,
  code text,
  sort_order int NOT NULL DEFAULT 0,
  medium text,
  curriculum text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX classes_name ON classes (tenant_id, lower(name), COALESCE(medium, '')) WHERE deleted_at IS NULL;

CREATE TABLE class_subjects (
  tenant_id uuid NOT NULL,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES subjects(id),
  group_id uuid REFERENCES groups(id),            -- NULL = every group
  PRIMARY KEY (class_id, subject_id)
);

CREATE TABLE courses (           -- structure only in Phase 1 (chapters/topics come later)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  subject_id uuid REFERENCES subjects(id),
  class_id uuid REFERENCES classes(id),
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);

CREATE TABLE classrooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches(id),
  name text NOT NULL,
  capacity int CHECK (capacity IS NULL OR capacity > 0),
  is_online boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE UNIQUE INDEX classrooms_name ON classrooms (branch_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid REFERENCES branches(id),
  class_id uuid REFERENCES classes(id),
  group_id uuid REFERENCES groups(id),
  session_id uuid REFERENCES academic_sessions(id),
  name text NOT NULL,
  code text NOT NULL,
  mode text NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline','online','hybrid')),
  class_format text NOT NULL DEFAULT 'group' CHECK (class_format IN ('group','one_to_one')),
  capacity int CHECK (capacity IS NULL OR capacity > 0),
  start_date date,
  end_date date,
  online_link text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','running','completed','cancelled')),
  cloned_from_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CHECK (class_format <> 'one_to_one' OR capacity = 1)
);
CREATE UNIQUE INDEX batches_code ON batches (tenant_id, lower(code)) WHERE deleted_at IS NULL;
CREATE INDEX batches_filter ON batches (tenant_id, status, session_id);

CREATE TABLE batch_subjects (
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES subjects(id),
  PRIMARY KEY (batch_id, subject_id)
);

-- Teachers arrive in M3 (task 3.5): teacher_id gets its foreign key then. Created now so batches can already be copied with their teachers.
CREATE TABLE batch_teachers (
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL,
  subject_id uuid REFERENCES subjects(id),
  role text NOT NULL DEFAULT 'primary' CHECK (role IN ('primary','assistant'))
);
CREATE UNIQUE INDEX batch_teachers_uq ON batch_teachers (batch_id, teacher_id, COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['education_levels','groups','subjects','classes','class_subjects','courses','classrooms','batches','batch_subjects','batch_teachers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
