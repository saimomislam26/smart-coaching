-- One person, several centers. Every center keeps its OWN login row for a guardian/student (tenant isolation is unchanged); rows that belong to the same
-- person share an `account_id`. The password hash is kept identical across the group, so one sign-in works for all of them, and the sign-in then
-- offers the centers (name + logo) to choose from. Rows are grouped when a person accepts an invitation with an email that already has a login elsewhere
-- (and proves it by typing the existing password).
ALTER TABLE users ADD COLUMN account_id uuid;
CREATE INDEX users_account ON users (account_id) WHERE account_id IS NOT NULL;
