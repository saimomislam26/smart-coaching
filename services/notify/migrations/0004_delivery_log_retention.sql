-- Notify: old delivery-log rows (older than 90 days) may be removed by the daily clean-up, which works across centers.
-- A DELETE-only policy: it matches nothing unless the clean-up switches `app.purge` on, and even then only rows older than 90 days.
CREATE POLICY purge_old ON delivery_log FOR DELETE
  USING (current_setting('app.purge', true) = 'on' AND created_at < now() - interval '90 days');
