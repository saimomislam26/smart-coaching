# Phase 1 — ER Diagrams & Database Schema

Status: Draft v1 · Date: 2026-11-04
Scope: Phase 1 services — **S5 Auth**, **S2 Core**, **S3 Billing**, **S4 Notification/Audit**. (Gateway is stateless; frontends have no DB.)
Related: `03-PHASE1-FEATURES-AND-SERVICES.md`

---

## 1. Database Conventions

- **One PostgreSQL 16 instance locally, one schema per service** (`auth`, `core`, `billing`, `notify`). Each service has its own DB role that can only access its schema. Splitting into separate databases later requires no code change.
- **No cross-schema foreign keys.** References to another service's entity are plain `uuid` columns (marked `-- ref:`), validated through APIs/events. Local projections (read copies built from events) are used where needed.
- **Every tenant-owned table has `tenant_id uuid NOT NULL`** and a row-level-security policy (see §2).
- Primary keys: `uuid` (`gen_random_uuid()`; UUIDv7 recommended in app code for index locality).
- Common columns: `created_at timestamptz`, `updated_at timestamptz`, `created_by uuid`, and `deleted_at timestamptz` (soft delete) on business entities. Money is `numeric(12,2)` in BDT. Dates for classes use `date`/`timestamptz`; the tenant timezone default is `Asia/Dhaka`.
- Enums: implemented as `text` + `CHECK` constraints (easier migrations than native enums).
- Every service has an `outbox` table (transactional outbox) and `processed_events` table (idempotent consumers).
- Indexes: every query path starts with `(tenant_id, …)`.

---

## 2. Tenant Isolation (RLS) Pattern

Applied to every tenant-owned table in every schema:

```sql
ALTER TABLE core.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.students FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON core.students
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- NULLIF is required: after a transaction ends the setting reverts to '' and ''::uuid would raise an error.
```

The service sets `SET LOCAL app.tenant_id = '<uuid>'` at the start of every request transaction (from the verified JWT). The app DB role is **not** a superuser and does not have `BYPASSRLS`. Platform-admin queries use a separate role/policy path and are always audited.

---

## 3. Common Shared Tables (in each service schema)

```sql
CREATE TABLE outbox (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid,
  event_type    text NOT NULL,          -- e.g. enrollment.approved
  event_version int  NOT NULL DEFAULT 1,
  payload       jsonb NOT NULL,
  actor_id      uuid,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  published_at  timestamptz
);
CREATE INDEX outbox_unpublished ON outbox (occurred_at) WHERE published_at IS NULL;

CREATE TABLE processed_events (
  event_id     uuid PRIMARY KEY,
  consumer     text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
```

---

## 4. S5 — Auth Service (`auth` schema)

### 4.1 ER Diagram

```mermaid
erDiagram
    USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : assigned
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included
    USERS ||--o{ SESSIONS : opens
    USERS ||--o{ LOGIN_HISTORY : logs
    USERS ||--o{ OTP_CODES : requests
    USERS ||--o{ GUARDIAN_LINKS : "guardian side"

    USERS {
      uuid id PK
      uuid tenant_id "null for platform users"
      text user_type
      text phone
      text email
      text password_hash
      text status
      text display_name
      text locale
      bool twofa_enabled
    }
    ROLES {
      uuid id PK
      uuid tenant_id "null = system role"
      text key
      text name
      bool is_system
    }
    PERMISSIONS {
      uuid id PK
      text key "module.resource.action"
    }
    USER_ROLES {
      uuid id PK
      uuid user_id FK
      uuid role_id FK
      text scope_type "tenant|branch"
      uuid branch_id
    }
    SESSIONS {
      uuid id PK
      uuid user_id FK
      uuid family_id
      text refresh_token_hash
      timestamptz expires_at
      timestamptz revoked_at
    }
    GUARDIAN_LINKS {
      uuid id PK
      uuid guardian_user_id FK
      uuid student_id "ref core.students"
      bool active
    }
```

### 4.2 Schema (DDL)

```sql
CREATE SCHEMA auth;

CREATE TABLE auth.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid,                       -- NULL only for platform users
  user_type          text NOT NULL CHECK (user_type IN ('platform','staff','teacher','student','guardian')),
  display_name       text NOT NULL,
  phone              text,                       -- normalized +8801XXXXXXXXX
  email              text,
  password_hash      text,                       -- argon2id; NULL until invite accepted
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','disabled')),
  locale             text NOT NULL DEFAULT 'bn',
  must_change_password boolean NOT NULL DEFAULT false,
  twofa_enabled      boolean NOT NULL DEFAULT false,   -- P2
  twofa_secret_enc   bytea,                            -- P2, encrypted
  profile_ref_id     uuid,                       -- ref: core.students/teachers/guardians id
  last_login_at      timestamptz,
  failed_attempts    int NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CHECK ((user_type = 'platform') = (tenant_id IS NULL)),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE UNIQUE INDEX users_tenant_phone ON auth.users (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), phone) WHERE phone IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_tenant_email ON auth.users (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE auth.permissions (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key      text NOT NULL UNIQUE,                 -- e.g. fees.invoice.create
  module   text NOT NULL,
  resource text NOT NULL,
  action   text NOT NULL CHECK (action IN ('create','read','update','delete','approve','export')),
  description text
);

CREATE TABLE auth.roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid,                              -- NULL = system role template
  key         text NOT NULL,                     -- owner, center_admin, teacher, ...
  name        text NOT NULL,
  description text,
  is_system   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);

CREATE TABLE auth.role_permissions (
  role_id       uuid NOT NULL REFERENCES auth.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES auth.permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE auth.user_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id    uuid NOT NULL REFERENCES auth.roles(id),
  scope_type text NOT NULL DEFAULT 'tenant' CHECK (scope_type IN ('tenant','branch')),
  branch_id  uuid,                               -- ref: core.branches; required when scope_type='branch'
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (scope_type <> 'branch' OR branch_id IS NOT NULL)
);
CREATE INDEX user_roles_user ON auth.user_roles (user_id);

CREATE TABLE auth.sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid,
  user_id            uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  family_id          uuid NOT NULL,              -- refresh-token rotation family (reuse detection)
  refresh_token_hash text NOT NULL,
  device_name        text,
  ip                 inet,
  user_agent         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz,
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz,
  revoked_reason     text
);
CREATE INDEX sessions_user ON auth.sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_family ON auth.sessions (family_id);

CREATE TABLE auth.login_history (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid,
  user_id    uuid,
  identifier text NOT NULL,
  success    boolean NOT NULL,
  failure_reason text,
  ip         inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_history_user ON auth.login_history (tenant_id, user_id, created_at DESC);

CREATE TABLE auth.otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid,
  user_id     uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('password_reset','invite','login','phone_verify')),
  code_hash   text NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('sms','email')),
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Projection of core.student_guardians, kept in sync via events (guardian.link.changed).
-- Used to put linked_student_ids into the guardian's JWT.
CREATE TABLE auth.guardian_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  student_id       uuid NOT NULL,                -- ref: core.students
  relation         text,
  active           boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, guardian_user_id, student_id)
);

-- Tenant-user projection is NOT kept; tenant existence validated via claims + tenant.created / tenant.suspended events.
CREATE TABLE auth.tenant_status (
  tenant_id uuid PRIMARY KEY,
  status    text NOT NULL,                       -- active | suspended
  updated_at timestamptz NOT NULL DEFAULT now()
);
```

Seed data: system permissions (generated from code decorators) and system roles — `super_admin`, `platform_admin`, `support`, `owner`, `center_admin`, `branch_manager`, `academic_coordinator`, `accounts_manager`, `receptionist`, `teacher`, `student`, `guardian`. New tenants get their own **copies** of the tenant-level roles (so tenants can customise without affecting others).

**JWT claims:** `sub`, `tenant_id`, `user_type`, `roles[]`, `perms_hash` (full permission list is in Redis, keyed by hash), `branch_ids[]`, `linked_student_ids[]` (guardians), `profile_ref_id`, `sid`, `exp` (15 min).

---

## 5. S2 — Core Service (`core` schema)

### 5.1 ER Diagram — Tenant & Academic

```mermaid
erDiagram
    TENANTS ||--o{ BRANCHES : has
    TENANTS ||--o{ TENANT_SETTINGS : configures
    TENANTS ||--o{ ACADEMIC_SESSIONS : defines
    TENANTS ||--o{ HOLIDAYS : declares
    BRANCHES ||--o{ CLASSROOMS : contains
    EDUCATION_LEVELS ||--o{ CLASSES : groups
    CLASSES ||--o{ CLASS_SUBJECTS : offers
    SUBJECTS ||--o{ CLASS_SUBJECTS : offered_in
    GROUPS ||--o{ CLASSES : "optional group"
    CLASSES ||--o{ BATCHES : has
    ACADEMIC_SESSIONS ||--o{ BATCHES : in
    BRANCHES ||--o{ BATCHES : hosts
    BATCHES ||--o{ BATCH_SUBJECTS : covers
    SUBJECTS ||--o{ BATCH_SUBJECTS : covered
    BATCHES ||--o{ BATCH_TEACHERS : taught_by
    BATCHES ||--o{ BATCH_SCHEDULE_RULES : timetable
    SUBJECTS ||--o{ COURSES : "has"
```

### 5.2 ER Diagram — People, Enrollment, Scheduling, Attendance

```mermaid
erDiagram
    STUDENTS ||--o{ STUDENT_GUARDIANS : linked
    GUARDIANS ||--o{ STUDENT_GUARDIANS : linked
    STUDENTS ||--o{ ENROLLMENTS : has
    BATCHES ||--o{ ENROLLMENTS : enrolls
    ENROLLMENTS ||--o{ ENROLLMENT_HISTORY : tracked
    BATCHES ||--o{ WAITING_LIST : queue
    TEACHERS ||--o{ TEACHER_SUBJECTS : teaches
    TEACHERS ||--o{ TEACHER_AVAILABILITY : available
    TEACHERS ||--o{ BATCH_TEACHERS : assigned
    BATCHES ||--o{ CLASS_SESSIONS : generates
    BATCH_SCHEDULE_RULES ||--o{ CLASS_SESSIONS : "recurrence source"
    CLASSROOMS ||--o{ CLASS_SESSIONS : used_in
    TEACHERS ||--o{ CLASS_SESSIONS : conducts
    CLASS_SESSIONS ||--o{ STUDENT_ATTENDANCE : records
    STUDENTS ||--o{ STUDENT_ATTENDANCE : marked
    STUDENT_ATTENDANCE ||--o{ ATTENDANCE_CORRECTIONS : corrected
    TEACHERS ||--o{ TEACHER_ATTENDANCE : daily
    TEACHERS ||--o{ TEACHER_LEAVES : requests
```

### 5.3 Schema (DDL)

```sql
CREATE SCHEMA core;

-- ============ TENANT & CONFIG ============
CREATE TABLE core.tenants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  slug          text NOT NULL UNIQUE,
  tenant_type   text NOT NULL CHECK (tenant_type IN ('coaching_center','solo_tutor')),
  business_models text[] NOT NULL DEFAULT '{}',   -- class_based, subject_based, hybrid, online, multi_branch
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended','closed')),
  plan_code     text NOT NULL DEFAULT 'trial',    -- manual assignment in P1
  plan_expires_at timestamptz,
  owner_user_id uuid,                             -- ref: auth.users
  phone         text, email text,
  address       jsonb,                            -- {division,district,upazila,line1,...}
  logo_file_id  uuid, banner_file_id uuid,
  timezone      text NOT NULL DEFAULT 'Asia/Dhaka',
  default_locale text NOT NULL DEFAULT 'bn',
  mediums       text[] NOT NULL DEFAULT '{}',     -- bangla, english_version, english_medium
  curricula     text[] NOT NULL DEFAULT '{}',     -- nctb, cambridge, edexcel
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- tenants: RLS policy uses id = current tenant; platform role bypasses via separate policy.

CREATE TABLE core.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL, code text NOT NULL,
  phone text, address jsonb, manager_user_id uuid,
  is_main boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, code)
);

CREATE TABLE core.tenant_settings (
  tenant_id uuid NOT NULL, key text NOT NULL,
  value jsonb NOT NULL, version int NOT NULL DEFAULT 1,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);
-- Keys (validated by JSON schema in app): enrollment.rules, fees.defaults, attendance.rules,
--   notifications.preferences, features.flags, grading.scale, branding.theme, numbering.formats

CREATE TABLE core.operating_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid REFERENCES core.branches(id),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  is_open boolean NOT NULL DEFAULT true, open_time time, close_time time
);

CREATE TABLE core.holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid REFERENCES core.branches(id),
  holiday_date date NOT NULL, title text NOT NULL, kind text NOT NULL DEFAULT 'holiday'
);
CREATE INDEX holidays_lookup ON core.holidays (tenant_id, holiday_date);

CREATE TABLE core.academic_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL,       -- "2026", "Jan–Dec 2026"
  start_date date NOT NULL, end_date date NOT NULL,
  is_current boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date)
);

-- ============ ACADEMIC STRUCTURE ============
CREATE TABLE core.education_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL, sort_order int NOT NULL DEFAULT 0   -- Primary, Secondary, HSC, Admission...
);
CREATE TABLE core.classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, level_id uuid REFERENCES core.education_levels(id),
  name text NOT NULL, code text, sort_order int NOT NULL DEFAULT 0,
  medium text, curriculum text, is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz
);
CREATE TABLE core.groups (   -- Science / Commerce / Humanities
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL
);
CREATE TABLE core.subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL, code text, is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz
);
CREATE TABLE core.class_subjects (
  tenant_id uuid NOT NULL,
  class_id uuid NOT NULL REFERENCES core.classes(id),
  subject_id uuid NOT NULL REFERENCES core.subjects(id),
  group_id uuid REFERENCES core.groups(id),
  PRIMARY KEY (class_id, subject_id)
);
CREATE TABLE core.courses (          -- structure only in P1 (chapters/topics added in P2)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, subject_id uuid REFERENCES core.subjects(id),
  class_id uuid REFERENCES core.classes(id), name text NOT NULL, description text,
  deleted_at timestamptz
);
CREATE TABLE core.classrooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid NOT NULL REFERENCES core.branches(id),
  name text NOT NULL, capacity int, is_online boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE core.batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, branch_id uuid REFERENCES core.branches(id),
  class_id uuid REFERENCES core.classes(id), group_id uuid REFERENCES core.groups(id),
  session_id uuid REFERENCES core.academic_sessions(id),
  name text NOT NULL, code text NOT NULL,
  mode text NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline','online','hybrid')),
  class_format text NOT NULL DEFAULT 'group' CHECK (class_format IN ('group','one_to_one')),
  capacity int, enrollment_limit int,
  start_date date, end_date date,
  fee_plan_id uuid,                                   -- ref: billing.fee_plans (informational; billing owns pricing)
  online_link text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','running','completed','cancelled')),
  cloned_from_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, code)
);
CREATE INDEX batches_filter ON core.batches (tenant_id, status, session_id);

CREATE TABLE core.batch_subjects (
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES core.batches(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES core.subjects(id),
  PRIMARY KEY (batch_id, subject_id)
);

-- ============ PEOPLE ============
CREATE TABLE core.students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, student_code text NOT NULL,     -- human-readable unique ID, tenant-configurable format
  full_name text NOT NULL, photo_file_id uuid,
  phone text, email text, date_of_birth date, gender text,
  address jsonb, institution_name text,
  current_class_id uuid REFERENCES core.classes(id), group_id uuid REFERENCES core.groups(id),
  emergency_contact jsonb, previous_records jsonb,
  admission_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended','graduated','transferred')),
  user_id uuid,                                            -- ref: auth.users (optional student login)
  qr_token text NOT NULL,                                  -- random token for QR attendance
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, student_code), UNIQUE (qr_token)
);
CREATE INDEX students_search ON core.students (tenant_id, status);
CREATE INDEX students_name_trgm ON core.students USING gin (full_name gin_trgm_ops);  -- needs pg_trgm

CREATE TABLE core.guardians (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, full_name text NOT NULL, phone text NOT NULL, email text,
  occupation text, address jsonb, user_id uuid,            -- ref: auth.users
  created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE TABLE core.student_guardians (       -- SOURCE OF TRUTH for guardian ↔ student allocation
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES core.students(id),
  guardian_id uuid NOT NULL REFERENCES core.guardians(id),
  relation text NOT NULL, is_primary boolean NOT NULL DEFAULT false,
  can_view_results boolean NOT NULL DEFAULT true, can_view_fees boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (student_id, guardian_id)
);

CREATE TABLE core.teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, teacher_code text NOT NULL, full_name text NOT NULL, photo_file_id uuid,
  phone text, email text, address jsonb,
  qualifications jsonb, specialization text, experience_years numeric(4,1),
  employment_type text NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time','part_time','visiting','contractual')),
  joining_date date, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','on_leave','resigned')),
  user_id uuid,                                            -- ref: auth.users
  created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  UNIQUE (tenant_id, teacher_code)
);
CREATE TABLE core.teacher_branches (
  tenant_id uuid NOT NULL, teacher_id uuid NOT NULL REFERENCES core.teachers(id), branch_id uuid NOT NULL REFERENCES core.branches(id),
  PRIMARY KEY (teacher_id, branch_id)
);
CREATE TABLE core.teacher_subjects (
  tenant_id uuid NOT NULL, teacher_id uuid NOT NULL REFERENCES core.teachers(id), subject_id uuid NOT NULL REFERENCES core.subjects(id),
  PRIMARY KEY (teacher_id, subject_id)
);
CREATE TABLE core.teacher_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, teacher_id uuid NOT NULL REFERENCES core.teachers(id),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6), start_time time NOT NULL, end_time time NOT NULL
);
CREATE TABLE core.batch_teachers (
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL REFERENCES core.batches(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL REFERENCES core.teachers(id),
  subject_id uuid REFERENCES core.subjects(id),
  role text NOT NULL DEFAULT 'primary' CHECK (role IN ('primary','assistant'))
);
CREATE UNIQUE INDEX batch_teachers_uq ON core.batch_teachers
  (batch_id, teacher_id, COALESCE(subject_id,'00000000-0000-0000-0000-000000000000'));

-- ============ ENROLLMENT (approval always required in P1) ============
CREATE TABLE core.enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES core.students(id),
  batch_id uuid NOT NULL REFERENCES core.batches(id),
  subject_id uuid REFERENCES core.subjects(id),            -- set for subject-level enrollment
  enrollment_kind text NOT NULL DEFAULT 'regular' CHECK (enrollment_kind IN ('regular','trial','temporary')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','active','completed','withdrawn','transferred')),
  start_date date, end_date date,                           -- end_date required for trial/temporary
  package_code text,                                        -- custom enrollment package (billing resolves price)
  requested_by uuid, approved_by uuid, approved_at timestamptz, rejection_reason text,
  transferred_from_enrollment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX enrollments_one_open ON core.enrollments
  (tenant_id, student_id, batch_id, COALESCE(subject_id,'00000000-0000-0000-0000-000000000000'))
  WHERE status IN ('pending','approved','active');
CREATE INDEX enrollments_batch ON core.enrollments (tenant_id, batch_id, status);

CREATE TABLE core.enrollment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, enrollment_id uuid NOT NULL REFERENCES core.enrollments(id),
  from_status text, to_status text NOT NULL, actor_id uuid, note text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE core.waiting_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, batch_id uuid NOT NULL REFERENCES core.batches(id),
  student_id uuid NOT NULL REFERENCES core.students(id), position int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (batch_id, student_id)
);

-- ============ SCHEDULING ============
CREATE TABLE core.batch_schedule_rules (          -- recurring weekly pattern
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, batch_id uuid NOT NULL REFERENCES core.batches(id) ON DELETE CASCADE,
  subject_id uuid REFERENCES core.subjects(id), teacher_id uuid REFERENCES core.teachers(id),
  classroom_id uuid REFERENCES core.classrooms(id),
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL, end_time time NOT NULL,
  valid_from date NOT NULL, valid_to date, is_active boolean NOT NULL DEFAULT true,
  CHECK (end_time > start_time)
);

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE core.class_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, batch_id uuid NOT NULL REFERENCES core.batches(id),
  subject_id uuid REFERENCES core.subjects(id),
  rule_id uuid REFERENCES core.batch_schedule_rules(id),    -- NULL for one-time classes
  teacher_id uuid REFERENCES core.teachers(id),
  substitute_teacher_id uuid REFERENCES core.teachers(id),
  classroom_id uuid REFERENCES core.classrooms(id),
  mode text NOT NULL DEFAULT 'offline' CHECK (mode IN ('offline','online','hybrid')),
  online_link text,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','completed','cancelled','rescheduled')),
  cancel_reason text, rescheduled_to_session_id uuid,
  actual_start timestamptz, actual_end timestamptz,
  topic_covered text, teacher_remarks text, announcement text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- DB-level conflict guards (final safety net; app checks first for friendly errors)
  CONSTRAINT no_teacher_overlap EXCLUDE USING gist
    (tenant_id WITH =, COALESCE(substitute_teacher_id, teacher_id) WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status = 'scheduled' AND COALESCE(substitute_teacher_id, teacher_id) IS NOT NULL),
  CONSTRAINT no_room_overlap EXCLUDE USING gist
    (tenant_id WITH =, classroom_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status = 'scheduled' AND classroom_id IS NOT NULL)
);
CREATE INDEX sessions_calendar ON core.class_sessions (tenant_id, starts_at);
CREATE INDEX sessions_batch ON core.class_sessions (tenant_id, batch_id, starts_at);

-- ============ ATTENDANCE ============
CREATE TABLE core.student_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES core.class_sessions(id),
  student_id uuid NOT NULL REFERENCES core.students(id),
  status text NOT NULL CHECK (status IN ('present','absent','late','excused','left_early')),
  method text NOT NULL DEFAULT 'manual' CHECK (method IN ('manual','qr','teacher')),
  arrived_at timestamptz, left_at timestamptz, absence_reason text,
  marked_by uuid, marked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, student_id)
);
CREATE INDEX attendance_student ON core.student_attendance (tenant_id, student_id, marked_at DESC);

CREATE TABLE core.attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, attendance_id uuid NOT NULL REFERENCES core.student_attendance(id),
  requested_status text NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid NOT NULL, decided_by uuid, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE core.teacher_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, teacher_id uuid NOT NULL REFERENCES core.teachers(id),
  work_date date NOT NULL, check_in timestamptz, check_out timestamptz,
  status text NOT NULL CHECK (status IN ('present','absent','late','leave')), note text,
  UNIQUE (teacher_id, work_date)
);
CREATE TABLE core.teacher_leaves (          -- basic in P1
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, teacher_id uuid NOT NULL REFERENCES core.teachers(id),
  from_date date NOT NULL, to_date date NOT NULL, reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ IMPORT JOBS ============
CREATE TABLE core.import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('students','teachers')),
  file_id uuid NOT NULL, status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  total_rows int, success_rows int, failed_rows int, error_report_file_id uuid,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);

-- ============ FILE METADATA (P1 minimal; File service arrives P2) ============
CREATE TABLE core.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, bucket text NOT NULL, object_key text NOT NULL,
  content_type text, size_bytes bigint, uploaded_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ DASHBOARD READ MODEL (optional materialized views) ============
-- core.mv_daily_attendance, core.mv_enrollment_trend refreshed by job; see 06-TASK-PLAN.
```

---

## 6. S3 — Billing & Payments (`billing` schema)

### 6.1 ER Diagram

```mermaid
erDiagram
    FEE_PLANS ||--o{ FEE_PLAN_RULES : "price rules"
    FEE_PLANS ||--o{ FEE_ASSIGNMENTS : applied
    STUDENT_REFS ||--o{ FEE_ASSIGNMENTS : owns
    FEE_ASSIGNMENTS ||--o{ INVOICES : generates
    INVOICES ||--o{ INVOICE_ITEMS : contains
    INVOICES ||--o{ INSTALLMENTS : split_into
    DISCOUNT_RULES ||--o{ STUDENT_DISCOUNTS : granted
    STUDENT_REFS ||--o{ STUDENT_DISCOUNTS : receives
    INVOICES ||--o{ PAYMENT_ALLOCATIONS : paid_by
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
    PAYMENTS ||--o| GATEWAY_TRANSACTIONS : online
    PAYMENTS ||--o{ REFUNDS : reversed
    INVOICES ||--o{ WAIVERS : reduced
    PAYMENTS ||--o| RECEIPTS : issues
    INVOICES ||--o{ LEDGER_ENTRIES : posts
    PAYMENTS ||--o{ LEDGER_ENTRIES : posts
    APPROVAL_REQUESTS }o--|| WAIVERS : approves
    APPROVAL_REQUESTS }o--|| REFUNDS : approves
```

### 6.2 Schema (DDL)

```sql
CREATE SCHEMA billing;

-- Local projections built from core events (no cross-schema access)
CREATE TABLE billing.student_refs (
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, student_code text, full_name text NOT NULL,
  phone text, primary_guardian_phone text, sibling_group_key text,    -- for sibling discount
  status text, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);
CREATE TABLE billing.enrollment_refs (
  tenant_id uuid NOT NULL, enrollment_id uuid NOT NULL, student_id uuid NOT NULL,
  batch_id uuid, subject_id uuid, class_id uuid, session_id uuid, teacher_id uuid, branch_id uuid,
  enrollment_kind text, status text, start_date date, end_date date, package_code text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, enrollment_id)
);

-- ============ FEE CONFIGURATION ============
CREATE TABLE billing.fee_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL, code text,
  model text NOT NULL CHECK (model IN
    ('monthly','per_class','subject_monthly','batch_monthly','one_time','installment','admission','registration','exam','material','custom','free','scholarship')),
  amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  billing_cycle text CHECK (billing_cycle IN ('monthly','one_time','per_session','custom')),
  due_day smallint,                          -- day of month invoices fall due
  grace_days int NOT NULL DEFAULT 0,
  late_fee_type text CHECK (late_fee_type IN ('none','flat','percent','per_day')), late_fee_value numeric(12,2) DEFAULT 0,
  installment_template jsonb,                -- [{n:1,percent:40,due_offset_days:0},...]
  config jsonb NOT NULL DEFAULT '{}',        -- extensible rule data validated by JSON schema
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
-- Targeted overrides: price differs by class / subject / batch / teacher / session
CREATE TABLE billing.fee_plan_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, fee_plan_id uuid NOT NULL REFERENCES billing.fee_plans(id) ON DELETE CASCADE,
  class_id uuid, subject_id uuid, batch_id uuid, teacher_id uuid, session_id uuid, branch_id uuid,   -- all refs: core
  amount numeric(12,2) NOT NULL, priority int NOT NULL DEFAULT 0
);

CREATE TABLE billing.discount_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('student','sibling','scholarship','promo','custom')),
  value_type text NOT NULL CHECK (value_type IN ('flat','percent')), value numeric(12,2) NOT NULL,
  applies_to jsonb NOT NULL DEFAULT '{}',    -- {fee_models:[...], batch_ids:[...]}
  priority int NOT NULL DEFAULT 0, stackable boolean NOT NULL DEFAULT false,
  valid_from date, valid_to date, promo_code text, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE billing.student_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, discount_rule_id uuid NOT NULL REFERENCES billing.discount_rules(id),
  valid_from date, valid_to date, approved_by uuid, note text
);

-- Which fee plan applies to which enrollment (created when enrollment is approved)
CREATE TABLE billing.fee_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, student_id uuid NOT NULL, enrollment_id uuid NOT NULL,
  fee_plan_id uuid NOT NULL REFERENCES billing.fee_plans(id),
  base_amount numeric(12,2) NOT NULL,         -- PRICE SNAPSHOT at assignment time
  start_date date NOT NULL, end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fee_assign_enrollment ON billing.fee_assignments (tenant_id, enrollment_id);

-- ============ INVOICING ============
CREATE TABLE billing.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_no text NOT NULL,
  student_id uuid NOT NULL, fee_assignment_id uuid REFERENCES billing.fee_assignments(id),
  period_start date, period_end date,        -- e.g. the billed month
  issue_date date NOT NULL DEFAULT current_date, due_date date NOT NULL,
  subtotal numeric(12,2) NOT NULL, discount_total numeric(12,2) NOT NULL DEFAULT 0,
  late_fee_total numeric(12,2) NOT NULL DEFAULT 0, waiver_total numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL, paid_total numeric(12,2) NOT NULL DEFAULT 0,
  balance numeric(12,2) GENERATED ALWAYS AS (total - paid_total) STORED,
  status text NOT NULL DEFAULT 'issued'
    CHECK (status IN ('draft','issued','partially_paid','paid','overdue','cancelled','void')),
  pdf_file_id uuid, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_no),
  CHECK (paid_total >= 0)
);
-- Prevent duplicate generation of the same billing period (idempotent monthly job)
CREATE UNIQUE INDEX invoices_no_dup_period ON billing.invoices (tenant_id, fee_assignment_id, period_start) WHERE status <> 'void' AND fee_assignment_id IS NOT NULL;
CREATE INDEX invoices_student ON billing.invoices (tenant_id, student_id, status);
CREATE INDEX invoices_due ON billing.invoices (tenant_id, due_date) WHERE status IN ('issued','partially_paid','overdue');

CREATE TABLE billing.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL REFERENCES billing.invoices(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('fee','admission','registration','exam','material','custom','discount','late_fee','waiver','adjustment')),
  description text NOT NULL, quantity numeric(8,2) NOT NULL DEFAULT 1, unit_amount numeric(12,2) NOT NULL, amount numeric(12,2) NOT NULL,
  ref_type text, ref_id uuid                  -- batch/subject/discount reference
);
CREATE TABLE billing.installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL REFERENCES billing.invoices(id) ON DELETE CASCADE,
  seq int NOT NULL, amount numeric(12,2) NOT NULL, due_date date NOT NULL,
  paid_amount numeric(12,2) NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','paid','overdue')),
  UNIQUE (invoice_id, seq)
);

-- ============ PAYMENTS ============
CREATE TABLE billing.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_no text NOT NULL, student_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','bank_transfer','bkash','nagad','rocket','sslcommerz','other')),
  channel text NOT NULL CHECK (channel IN ('counter','online','manual_mobile_wallet')),
  status text NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('initiated','pending_verification','completed','failed','cancelled','refunded','partially_refunded')),
  transaction_ref text,                       -- bKash TrxID, bank ref, etc.
  payer_phone text, paid_at timestamptz, received_by uuid,
  verified_by uuid, verified_at timestamptz, verification_note text,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, payment_no)
);
CREATE UNIQUE INDEX payments_idem ON billing.payments (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX payments_trxref ON billing.payments (tenant_id, method, transaction_ref) WHERE transaction_ref IS NOT NULL AND status NOT IN ('failed','cancelled');
CREATE INDEX payments_student ON billing.payments (tenant_id, student_id, created_at DESC);

CREATE TABLE billing.payment_allocations (   -- one payment can cover several invoices/installments
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL REFERENCES billing.payments(id),
  invoice_id uuid NOT NULL REFERENCES billing.invoices(id), installment_id uuid REFERENCES billing.installments(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0)
);

CREATE TABLE billing.gateway_transactions (   -- SSLCommerz
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL REFERENCES billing.payments(id),
  provider text NOT NULL DEFAULT 'sslcommerz',
  tran_id text NOT NULL UNIQUE,               -- our transaction id sent to gateway
  session_key text, val_id text, bank_tran_id text, card_type text,
  amount numeric(12,2) NOT NULL, currency text NOT NULL DEFAULT 'BDT',
  status text NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated','validated','failed','cancelled','risk')),
  request_payload jsonb, ipn_payload jsonb, validation_payload jsonb,
  ipn_received_at timestamptz, validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE billing.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, payment_id uuid NOT NULL REFERENCES billing.payments(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0), reason text NOT NULL,
  method text NOT NULL, status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected','completed')),
  requested_by uuid NOT NULL, approved_by uuid, processed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE billing.waivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, invoice_id uuid NOT NULL REFERENCES billing.invoices(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0), reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected')),
  requested_by uuid NOT NULL, approved_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE billing.approval_requests (      -- generic sensitive-operation approvals
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('refund','waiver','payment_verification','invoice_void','export')),
  subject_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid NOT NULL, decided_by uuid, decided_at timestamptz, note text, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE billing.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, receipt_no text NOT NULL, payment_id uuid NOT NULL REFERENCES billing.payments(id),
  pdf_file_id uuid, issued_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, receipt_no)
);

-- ============ LEDGER (append-only) ============
CREATE TABLE billing.ledger_entries (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL, entry_date timestamptz NOT NULL DEFAULT now(),
  account text NOT NULL CHECK (account IN ('receivable','cash','bank','mobile_wallet','gateway_clearing','discount','waiver','late_fee_income','refund','revenue')),
  direction text NOT NULL CHECK (direction IN ('debit','credit')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  student_id uuid, invoice_id uuid, payment_id uuid, refund_id uuid,
  reverses_entry_id bigint REFERENCES billing.ledger_entries(id),
  memo text, created_by uuid
);
CREATE INDEX ledger_tenant_date ON billing.ledger_entries (tenant_id, entry_date);
-- Immutability: REVOKE UPDATE, DELETE ON billing.ledger_entries FROM app role; corrections are reversing entries.

CREATE TABLE billing.number_sequences (       -- gapless-ish per-tenant counters (invoice, payment, receipt)
  tenant_id uuid NOT NULL, kind text NOT NULL, year int NOT NULL, last_value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, kind, year)
);
```

**Money invariants (enforced in code + tests):** invoice `paid_total` = sum of allocations; ledger debits = credits per business event; completed payments are never edited — only refunded/reversed; SSLCommerz payment is marked `completed` only after the server-side **validation API** confirms amount/currency/tran_id.

---

## 7. S4 — Notification & Audit (`notify` schema)

### 7.1 ER Diagram

```mermaid
erDiagram
    NOTIFICATION_TEMPLATES ||--o{ NOTIFICATIONS : renders
    NOTIFICATIONS ||--o{ DELIVERY_ATTEMPTS : tries
    RECIPIENT_REFS ||--o{ NOTIFICATIONS : receives
    AUDIT_LOGS {
      bigint id PK
      uuid tenant_id
      uuid actor_id
      text action
      text entity_type
      uuid entity_id
      jsonb before_data
      jsonb after_data
    }
```

### 7.2 Schema (DDL)

```sql
CREATE SCHEMA notify;

CREATE TABLE notify.notification_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,                               -- NULL = system default, tenant row overrides it
  event_type text NOT NULL, channel text NOT NULL CHECK (channel IN ('in_app','sms','email')),
  locale text NOT NULL CHECK (locale IN ('bn','en')),
  subject text, body text NOT NULL,             -- "{{student_name}} was absent in {{batch}} on {{date}}"
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, event_type, channel, locale)
);

CREATE TABLE notify.recipient_refs (            -- projection: how to reach people
  tenant_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('student','guardian','teacher','staff')),
  ref_id uuid NOT NULL, user_id uuid, name text, phone text, email text, locale text DEFAULT 'bn',
  PRIMARY KEY (tenant_id, kind, ref_id)
);

CREATE TABLE notify.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, event_id uuid, event_type text NOT NULL,
  recipient_user_id uuid, recipient_phone text, recipient_email text,
  channel text NOT NULL CHECK (channel IN ('in_app','sms','email')),
  title text, body text NOT NULL, data jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','failed','skipped')),
  read_at timestamptz, sent_at timestamptz,
  segments int,                                 -- SMS segment count for usage metering
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, recipient_user_id, channel)   -- idempotency
);
CREATE INDEX notif_inbox ON notify.notifications (tenant_id, recipient_user_id, created_at DESC) WHERE channel = 'in_app';

CREATE TABLE notify.delivery_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, notification_id uuid NOT NULL REFERENCES notify.notifications(id) ON DELETE CASCADE,
  provider text NOT NULL, provider_message_id text, status text NOT NULL, error text, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notify.sms_usage (
  tenant_id uuid NOT NULL, month date NOT NULL, segments_sent int NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, month)
);

CREATE TABLE notify.audit_logs (                 -- append-only, partition by month in production
  id bigserial PRIMARY KEY,
  tenant_id uuid, actor_id uuid, actor_type text, actor_role text,
  action text NOT NULL,                          -- e.g. refund.approved, role.updated, student.exported
  entity_type text NOT NULL, entity_id uuid,
  before_data jsonb, after_data jsonb,
  ip inet, user_agent text, request_id text, source_service text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_time ON notify.audit_logs (tenant_id, occurred_at DESC);
CREATE INDEX audit_entity ON notify.audit_logs (tenant_id, entity_type, entity_id);
-- REVOKE UPDATE, DELETE ON notify.audit_logs FROM app role.
```

---

## 8. Cross-Service Data Flow (who owns what)

| Data | Source of truth | Copied to (projection) via events |
|---|---|---|
| Tenant, branches, settings | core | auth.tenant_status; billing & notify read settings via API + cache |
| Users, roles, sessions | auth | – (claims in JWT) |
| Student / guardian / teacher profile | core | billing.student_refs, notify.recipient_refs |
| Guardian ↔ student link | **core.student_guardians** | auth.guardian_links (→ JWT `linked_student_ids`) |
| Enrollment | core | billing.enrollment_refs |
| Pricing, invoices, payments, ledger | billing | – (core dashboard asks billing via API) |
| Notifications, audit | notify | – |

## 9. Indexing & Performance Notes

- All list endpoints paginated (cursor or `limit/offset ≤ 100`); filters index-backed.
- Hot paths: attendance by session (unique `(session_id, student_id)`), calendar by `(tenant_id, starts_at)`, invoices by `(tenant_id, student_id, status)`, due-date scanner partial index.
- Monthly invoice generation runs in batches per tenant (e.g. 500 assignments / transaction) and is idempotent via `invoices_no_dup_period`.
- Partition `notify.audit_logs`, `notify.notifications`, `core.student_attendance` by month when volume grows (not needed at MVP).
- Required extensions: `pgcrypto`/built-in `gen_random_uuid`, `pg_trgm`, `btree_gist`.

## 10. Migration & Seeding Strategy

- Tool: Prisma Migrate or Drizzle Kit (per-service migration folders). Each service owns and applies its own migrations at deploy.
- Backward-compatible changes only (expand → migrate → contract).
- Seeds: permissions + system roles (auth), default notification templates bn/en (notify), default fee/enrollment/attendance/notification settings and a demo tenant (core).
