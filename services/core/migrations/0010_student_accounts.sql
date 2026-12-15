-- A student can have a login too (invited like a guardian or teacher). Young students without email simply have none: their guardian is the account.
ALTER TABLE students ADD COLUMN user_id uuid;
