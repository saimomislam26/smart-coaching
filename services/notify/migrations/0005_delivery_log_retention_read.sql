-- Notify: the clean-up (0004) must also be allowed to *see* the old rows it deletes (a DELETE with a WHERE reads them first).
-- Same guard: only while `app.purge` is on, and only rows older than 90 days.
CREATE POLICY purge_old_read ON delivery_log FOR SELECT
  USING (current_setting('app.purge', true) = 'on' AND created_at < now() - interval '90 days');
