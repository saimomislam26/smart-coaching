-- A waiver can be asked for by one person and decided by another; a refusal keeps its reason.
ALTER TABLE waivers ADD COLUMN decision_note text, ADD COLUMN decided_at timestamptz;
