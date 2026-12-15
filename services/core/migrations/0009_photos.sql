-- Core: student and teacher photos use the same file pipeline as the logo (signed upload straight to storage).
ALTER TABLE files DROP CONSTRAINT files_purpose_check;
ALTER TABLE files ADD CONSTRAINT files_purpose_check CHECK (purpose IN ('logo','banner','student_photo','teacher_photo'));
ALTER TABLE files ADD COLUMN ref_id uuid;                 -- the student / teacher a photo belongs to
CREATE INDEX files_ref ON files (tenant_id, purpose, ref_id) WHERE ref_id IS NOT NULL;
ALTER TABLE students ADD COLUMN photo_file_id uuid;
ALTER TABLE teachers ADD COLUMN photo_file_id uuid;
