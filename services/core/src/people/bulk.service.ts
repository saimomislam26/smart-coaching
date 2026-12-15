import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, JwtClaims, hasPermission, withTenant } from '../lib';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { EnrollmentService } from './enrollment.service';
import { PeopleService } from './people.service';
import { assertFeature } from '../tenant/plan-guard';
import { audit } from './audit';
import { toCsv } from './csv';
import { Row, like, bad } from './util';

export const MAX_BULK = 500;
const MAX_EXPORT = 50_000;
const forbidden = () => new AppError('FORBIDDEN', 403, 'You do not have permission to perform this action');

/** Bulk changes (status, enroll) and CSV export of students and teachers (task 3.10). Every export and bulk change leaves a line in the audit trail. */
@Injectable()
export class BulkService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PeopleService) private people: PeopleService, @Inject(EnrollmentService) private enrollments: EnrollmentService) {}

  /**
   * Applies one action to up to 500 students. Each student is handled on its own (its own data-scope check, its own rules), so one failure never blocks the
   * others; the answer lists the outcome per student. Enrolling only creates requests — approval is still needed.
   */
  async bulk(c: JwtClaims, d: Row) {
    const t = tenantOf(c);
    const perm = d.action === 'status' ? 'students.student.update' : 'students.enrollment.create';
    if (!hasPermission(c.perms ?? [], perm)) throw forbidden();
    await withTenant(this.pool, t, (db) => assertFeature(db, t, 'bulk_actions', c));
    const ids = [...new Set<string>(d.ids)];
    if (ids.length === 0 || ids.length > MAX_BULK) throw bad('ids', `Choose between 1 and ${MAX_BULK} students`);
    if (d.action === 'status' && !d.status) throw bad('status', 'Status is required');
    if (d.action === 'enroll' && !d.batch_id) throw bad('batch_id', 'Batch is required');
    const results: { id: string; ok: boolean; code?: string; message?: string }[] = [];
    for (const id of ids) {
      try {
        await this.people.inScope(c, id);                                       // 404 for anything outside the caller's scope or center
        if (d.action === 'status') await this.people.setStudentStatus(c, id, d.status);
        else await this.enrollments.request(c, { student_id: id, batch_id: d.batch_id, kind: d.kind ?? 'regular', start_date: d.start_date, end_date: d.end_date, note: d.note });
        results.push({ id, ok: true });
      } catch (e: any) {
        if (!(e instanceof AppError)) throw e;
        results.push({ id, ok: false, code: e.code, message: e.errors?.[0]?.message ?? e.message });
      }
    }
    const ok = results.filter((r) => r.ok).length;
    await withTenant(this.pool, t, (db) => audit(db, t, c.sub, `students.bulk.${d.action}`, { requested: ids.length, ok, failed: ids.length - ok, status: d.status ?? null, batch_id: d.batch_id ?? null }));
    return { ok_count: ok, error_count: ids.length - ok, results };
  }

  /** Students as CSV: the same filters and the same data scope as the list (a teacher exports only their own students). */
  async exportStudents(c: JwtClaims, q: Row) {
    if (!hasPermission(c.perms ?? [], 'students.student.export')) throw forbidden();
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => {
      await assertFeature(db, t, 'export_csv', c);
      const args: unknown[] = []; const where = this.people.studentFilter(c, q, args);
      const rows = where ? (await db.query(
        `SELECT s.student_code, s.name, s.phone, s.email, s.gender, to_char(s.date_of_birth,'YYYY-MM-DD') AS dob, cl.name AS class_name, br.name AS branch_name, s.school_name, s.address, s.status,
                pg.name AS guardian_name, pg.phone AS guardian_phone, pg.relation AS guardian_relation,
                (SELECT string_agg(b.code, ';' ORDER BY b.code) FROM enrollments e JOIN batches b ON b.id=e.batch_id WHERE e.student_id=s.id AND e.status='approved') AS batches
           FROM students s LEFT JOIN classes cl ON cl.id=s.class_id LEFT JOIN branches br ON br.id=s.branch_id
           LEFT JOIN LATERAL (SELECT g.name, g.phone, sg.relation FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL WHERE sg.student_id=s.id ORDER BY sg.is_primary DESC LIMIT 1) pg ON true
          WHERE ${where.join(' AND ')} ORDER BY s.student_code LIMIT ${MAX_EXPORT}`, args)).rows : [];
      await audit(db, t, c.sub, 'students.export', { rows: rows.length, filters: { q: q.q ?? null, status: q.status ?? null, class_id: q.class_id ?? null, branch_id: q.branch_id ?? null, batch_id: q.batch_id ?? null } });
      return { filename: 'students.csv', content: toCsv(['student_id', 'name', 'phone', 'email', 'gender', 'date_of_birth', 'class', 'branch', 'school_name', 'address', 'status', 'guardian_name', 'guardian_phone', 'guardian_relation', 'batches'],
        rows.map((r) => [r.student_code, r.name, r.phone, r.email, r.gender, r.dob, r.class_name, r.branch_name, r.school_name, r.address, r.status, r.guardian_name, r.guardian_phone, r.guardian_relation, r.batches])) };
    });
  }

  async exportTeachers(c: JwtClaims, q: Row) {
    if (!hasPermission(c.perms ?? [], 'teachers.teacher.read')) throw forbidden();
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => {
      await assertFeature(db, t, 'export_csv', c);
      const args: unknown[] = []; const where = ['t.deleted_at IS NULL'];
      if (q.status) { args.push(String(q.status).split(',')); where.push(`t.status = ANY($${args.length})`); }
      if (q.employment_type) { args.push(q.employment_type); where.push(`t.employment_type=$${args.length}`); }
      if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); const n = args.length; where.push(`(lower(t.name) LIKE $${n} ESCAPE '\\' OR t.phone LIKE $${n} ESCAPE '\\' OR lower(t.teacher_code) LIKE $${n} ESCAPE '\\')`); }
      const rows = (await db.query(
        `SELECT t.teacher_code, t.name, t.phone, t.email, t.gender, t.qualification, t.employment_type, to_char(t.joining_date,'YYYY-MM-DD') AS joining_date, t.status,
                (SELECT string_agg(s.name, ';' ORDER BY s.name) FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=t.id) AS subjects,
                (SELECT string_agg(b.name, ';' ORDER BY b.name) FROM teacher_branches tb JOIN branches b ON b.id=tb.branch_id WHERE tb.teacher_id=t.id) AS branches
           FROM teachers t WHERE ${where.join(' AND ')} ORDER BY t.teacher_code LIMIT ${MAX_EXPORT}`, args)).rows;
      await audit(db, t, c.sub, 'teachers.export', { rows: rows.length, filters: { q: q.q ?? null, status: q.status ?? null, employment_type: q.employment_type ?? null } });
      return { filename: 'teachers.csv', content: toCsv(['teacher_id', 'name', 'phone', 'email', 'gender', 'qualification', 'employment_type', 'joining_date', 'status', 'subjects', 'branches'],
        rows.map((r) => [r.teacher_code, r.name, r.phone, r.email, r.gender, r.qualification, r.employment_type, r.joining_date, r.status, r.subjects, r.branches])) };
    });
  }
}
