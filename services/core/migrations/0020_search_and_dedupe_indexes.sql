-- Index review (M9-04). Rule: an index must serve a query that exists today, and must not be covered by another index.

-- Redundant: UNIQUE (session_id, student_id) already answers "who is marked in this class".
DROP INDEX IF EXISTS attendance_session;

-- Search boxes use  lower(col) LIKE '%text%'  (a plain b-tree cannot do that). Trigram indexes can, and they are only worth having where people type to find a row.
-- Students: name and phone already have one; the student code was missing (reception types codes all day).
CREATE INDEX IF NOT EXISTS students_code_trgm ON students USING gin (lower(student_code) public.gin_trgm_ops);
-- Guardians are looked up by name or phone from the family screens.
CREATE INDEX IF NOT EXISTS guardians_name_trgm ON guardians USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS guardians_phone_trgm ON guardians USING gin (phone public.gin_trgm_ops);

-- Audit trail "what did this person do": filter by actor, newest first. (Action and date filters ride on audit_log_tenant.)
CREATE INDEX IF NOT EXISTS audit_log_actor ON audit_log (tenant_id, actor_id, created_at DESC) WHERE actor_id IS NOT NULL;
