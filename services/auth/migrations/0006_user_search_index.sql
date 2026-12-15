-- The Users screen and the audit-trail actor picker search by name, phone or e-mail with  ILIKE '%text%'  (a b-tree cannot serve that).
-- All three columns are in the same OR, so all three need a trigram index or the planner falls back to reading every user of the center.
CREATE INDEX IF NOT EXISTS users_name_trgm ON users USING gin (display_name public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS users_phone_trgm ON users USING gin (phone public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS users_email_trgm ON users USING gin (email public.gin_trgm_ops);
