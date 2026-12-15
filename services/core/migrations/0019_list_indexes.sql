-- Indexes for the list screens and portals, so a page costs the same with a million rows as with a hundred.
-- Rule used: every list is "WHERE tenant + filters ORDER BY created_at / name LIMIT n", so the index starts with the tenant, then the
-- filter, then the sort column. (On a very large live table create these with CREATE INDEX CONCURRENTLY.)
CREATE INDEX IF NOT EXISTS students_recent ON students (tenant_id, created_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS teachers_by_name ON teachers (tenant_id, name) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS guardians_by_name ON guardians (tenant_id, name) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS batches_recent ON batches (tenant_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS enrollments_queue ON enrollments (tenant_id, status, created_at DESC);
-- a student's own attendance history joins sessions by (student, session); INCLUDE lets the percentage come from the index alone
CREATE INDEX IF NOT EXISTS attendance_by_student_session ON student_attendance (student_id, session_id) INCLUDE (status);
-- a teacher's own timetable (the substitute, when there is one, takes the class)
CREATE INDEX IF NOT EXISTS sessions_by_teacher ON class_sessions (tenant_id, (COALESCE(substitute_teacher_id, teacher_id)), starts_at);
CREATE INDEX IF NOT EXISTS teacher_attendance_by_day ON teacher_attendance (tenant_id, work_date);
CREATE INDEX IF NOT EXISTS corrections_queue ON attendance_corrections (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS teacher_leaves_queue ON teacher_leaves (tenant_id, status, created_at DESC);
