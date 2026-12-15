-- Runs once when this service's database container is first created.
-- The service connects as a normal (non-superuser) role so Row-Level Security cannot be bypassed.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE ROLE billing_app LOGIN PASSWORD 'billing_dev_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT ALL ON SCHEMA public TO billing_app;
