-- Auth service identity schema (own database; schema = {{schema}}).
CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid,                       -- NULL only for platform users
  user_type            text NOT NULL CHECK (user_type IN ('platform','staff','teacher','student','guardian')),
  display_name         text NOT NULL,
  phone                text,                       -- normalized +8801XXXXXXXXX
  email                text,
  password_hash        text,                       -- argon2id; NULL until invite accepted
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','disabled')),
  locale               text NOT NULL DEFAULT 'bn',
  must_change_password boolean NOT NULL DEFAULT false,
  twofa_enabled        boolean NOT NULL DEFAULT false,
  twofa_secret_enc     bytea,
  profile_ref_id       uuid,
  last_login_at        timestamptz,
  failed_attempts      int NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  CHECK ((user_type = 'platform') = (tenant_id IS NULL)),
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE UNIQUE INDEX users_tenant_phone ON users (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), phone) WHERE phone IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_tenant_email ON users (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;

-- Catalog shown in the role editor.
CREATE TABLE permissions (
  key         text PRIMARY KEY,                    -- e.g. fees.invoice.create
  module      text NOT NULL,
  resource    text NOT NULL,
  action      text NOT NULL,
  description text
);

CREATE TABLE roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid,                                -- NULL = system role / template
  key         text NOT NULL,
  name        text NOT NULL,
  description text,
  is_system   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX roles_tenant_key ON roles (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), key);

-- Grants may be exact keys or wildcards ("fees.*", "*"), so no FK to the catalog.
CREATE TABLE role_permissions (
  role_id        uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key text NOT NULL,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE user_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    uuid NOT NULL REFERENCES roles(id),
  scope_type text NOT NULL DEFAULT 'tenant' CHECK (scope_type IN ('tenant','branch')),
  branch_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (scope_type <> 'branch' OR branch_id IS NOT NULL)
);
CREATE INDEX user_roles_user ON user_roles (user_id);

-- One row per login session. The refresh token rotates in place; the previous hash is kept
-- so that replaying an already-rotated token (theft) can be detected and the session revoked.
CREATE TABLE sessions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid,
  user_id                 uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash      text NOT NULL,
  prev_refresh_token_hash text,
  device_name             text,
  ip                      text,
  user_agent              text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  last_used_at            timestamptz,
  expires_at              timestamptz NOT NULL,
  revoked_at              timestamptz,
  revoked_reason          text
);
CREATE INDEX sessions_user ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE login_history (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid,
  user_id        uuid,
  identifier     text NOT NULL,
  success        boolean NOT NULL,
  failure_reason text,
  ip             text,
  user_agent     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_history_user ON login_history (tenant_id, user_id, created_at DESC);

CREATE TABLE otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid,
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('password_reset','invite','login','phone_verify')),
  code_hash   text NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('sms','email')),
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Projection of core's guardian↔student links (kept in sync by events); feeds linked_student_ids in the JWT.
CREATE TABLE guardian_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id       uuid NOT NULL,
  relation         text,
  active           boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, guardian_user_id, student_id)
);

-- Tenant state known to Auth (from tenant.created / tenant.suspended events). slug lets users log in by center name.
CREATE TABLE tenant_status (
  tenant_id  uuid PRIMARY KEY,
  slug       text UNIQUE,
  status     text NOT NULL DEFAULT 'active',
  updated_at timestamptz NOT NULL DEFAULT now()
);
