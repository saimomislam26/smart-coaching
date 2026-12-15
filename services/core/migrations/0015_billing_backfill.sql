-- Billing (M6) starts keeping its own copy of students and enrollments from events. Everything created before that is announced
-- once here, in the same shape as the live events (see src/people/snapshots.ts). The outbox relay delivers them after start-up.
DO $$
DECLARE
  t record;
  stamp text := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
BEGIN
  PERFORM set_config('app.platform', 'on', true);                 -- to list every center
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);        -- row-level security applies to migrations too

    INSERT INTO outbox (tenant_id, event_type, payload)
    SELECT t.id, 'student.updated', jsonb_build_object(
             'tenant_id', t.id, 'student_id', s.id, 'student_code', s.student_code, 'name', s.name, 'phone', s.phone, 'status', s.status,
             'branch_id', s.branch_id, 'class_id', s.class_id, 'deleted', s.deleted_at IS NOT NULL,
             'primary_guardian_phone', (SELECT g.phone FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL
                                         WHERE sg.student_id=s.id ORDER BY sg.is_primary DESC, g.id LIMIT 1),
             'as_of', stamp)
      FROM students s WHERE s.tenant_id = t.id;

    INSERT INTO outbox (tenant_id, event_type, payload)
    SELECT t.id, 'enrollment.synced', jsonb_build_object('tenant_id', t.id, 'enrollment_id', e.id, 'student_id', e.student_id, 'batch_id', e.batch_id, 'kind', e.kind,
             'snapshot', jsonb_build_object(
               'enrollment_id', e.id, 'student_id', e.student_id, 'batch_id', e.batch_id, 'kind', e.kind, 'status', e.status,
               'start_date', to_char(e.start_date,'YYYY-MM-DD'), 'end_date', to_char(e.end_date,'YYYY-MM-DD'),
               'class_id', b.class_id, 'branch_id', b.branch_id, 'session_id', b.session_id,
               'teacher_id', (SELECT bt.teacher_id FROM batch_teachers bt WHERE bt.batch_id=b.id AND bt.role='primary' ORDER BY bt.teacher_id LIMIT 1),
               'subject_ids', ARRAY(SELECT bs.subject_id::text FROM batch_subjects bs WHERE bs.batch_id=b.id ORDER BY 1),
               'as_of', stamp))
      FROM enrollments e JOIN batches b ON b.id = e.batch_id WHERE e.tenant_id = t.id;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.platform', '', true);
END $$;
