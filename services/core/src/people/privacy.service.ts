import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, assertStudentAccess, notFound, studentIdFilter, withTenant } from '../lib';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { audit } from './audit';
import { PeopleService } from './people.service';
import { Row, UUID, bad, clean } from './util';

/**
 * Privacy requests about a student: a copy of the data held (export) or erasure (delete).
 * The family asks (students and guardians, for their own children only); center staff with the delete right decide.
 */
@Injectable()
export class PrivacyService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PeopleService) private people: PeopleService) {}
  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>) { const t = tenantOf(c); return withTenant(this.pool, t, (db) => fn(db, t)); }

  private ownIds(c: JwtClaims): string[] {
    if (c.user_type !== 'student' && c.user_type !== 'guardian') throw new AppError('FORBIDDEN', 403, 'This is for student and guardian accounts');
    return studentIdFilter(c) ?? [];
  }
  private static COLS = `r.id, r.student_id, s.name AS student_name, s.student_code, r.kind, r.status, r.note, r.decision_note, r.created_at, r.decided_at`;

  /** The family asks for a copy of the data or for erasure of one of their children. */
  request(c: JwtClaims, d: { student_id: string; kind: string; note?: string }) {
    return this.run(c, async (db, t) => {
      const mine = this.ownIds(c);
      if (!UUID.test(d.student_id) || !mine.includes(d.student_id)) throw notFound('Student');
      if (!['export', 'delete'].includes(d.kind)) throw bad('kind', 'Choose export or delete');
      if (!(await db.query('SELECT 1 FROM students WHERE id=$1 AND deleted_at IS NULL', [d.student_id])).rowCount) throw notFound('Student');
      try {
        const id = (await db.query('INSERT INTO privacy_requests(tenant_id, student_id, kind, note, requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [t, d.student_id, d.kind, clean(d.note) ?? null, c.sub])).rows[0].id;
        await audit(db, t, c.sub, 'privacy.requested', { request_id: id, student_id: d.student_id, kind: d.kind });
        return this.one(db, id);
      } catch (e: any) { if (e?.code === '23505') throw new AppError('PRIVACY_REQUEST_EXISTS', 409, 'A request like this is already waiting'); throw e; }
    });
  }
  private async one(db: PoolClient, id: string) { return (await db.query(`SELECT ${PrivacyService.COLS} FROM privacy_requests r JOIN students s ON s.id=r.student_id WHERE r.id=$1`, [id])).rows[0]; }

  mine(c: JwtClaims) {
    return this.run(c, async (db) => {
      const ids = this.ownIds(c);
      return { data: (await db.query(`SELECT ${PrivacyService.COLS} FROM privacy_requests r JOIN students s ON s.id=r.student_id WHERE r.student_id = ANY($1) ORDER BY r.created_at DESC LIMIT 50`, [ids])).rows };
    });
  }

  list(c: JwtClaims, q: Row) {
    return this.run(c, async (db) => ({
      data: (await db.query(`SELECT ${PrivacyService.COLS} FROM privacy_requests r JOIN students s ON s.id=r.student_id
        WHERE CASE WHEN $1='decided' THEN r.status <> 'pending' ELSE r.status = 'pending' END ORDER BY r.created_at DESC LIMIT 100`, [q.status === 'decided' ? 'decided' : 'pending'])).rows,
    }));
  }

  /** Everything the center holds about the student in Core (the money side is in Billing). */
  private async bundle(db: PoolClient, studentId: string) {
    const student = (await db.query("SELECT id, student_code, name, phone, email, gender, to_char(date_of_birth,'YYYY-MM-DD') AS date_of_birth, address, school_name, status, created_at FROM students WHERE id=$1", [studentId])).rows[0];
    if (!student) throw notFound('Student');
    const guardians = (await db.query('SELECT g.name, g.phone, g.email, sg.relation, sg.is_primary FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id WHERE sg.student_id=$1', [studentId])).rows;
    const enrollments = (await db.query('SELECT e.status, e.kind, b.name AS batch, e.created_at FROM enrollments e JOIN batches b ON b.id=e.batch_id WHERE e.student_id=$1 ORDER BY e.created_at', [studentId])).rows;
    const attendance = (await db.query(`SELECT a.status, a.method, a.absence_reason, a.marked_at, to_char(cs.starts_at AT TIME ZONE 'Asia/Dhaka','YYYY-MM-DD') AS date FROM student_attendance a JOIN class_sessions cs ON cs.id=a.session_id WHERE a.student_id=$1 ORDER BY a.marked_at LIMIT 5000`, [studentId])).rows;
    return { exported_at: new Date().toISOString(), student, guardians, enrollments, attendance };
  }

  /** The copy of the data, for a request that the center has completed (family) — never before. */
  data(c: JwtClaims, id: string) {
    return this.run(c, async (db) => {
      const ids = this.ownIds(c);
      const r = (await db.query("SELECT student_id, kind, status FROM privacy_requests WHERE id=$1", [UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000'])).rows[0];
      if (!r || !ids.includes(r.student_id)) throw notFound('Request');
      if (r.kind !== 'export' || r.status !== 'done') throw new AppError('NOT_READY', 409, 'The copy is available once the center has completed the request');
      return this.bundle(db, r.student_id);
    });
  }

  /** The center answers: complete (export is released; delete erases the personal details) or refuse with a reason. */
  decide(c: JwtClaims, id: string, accept: boolean, note?: string) {
    return this.run(c, async (db, t) => {
      const r = (await db.query('SELECT id, student_id, kind, status FROM privacy_requests WHERE id=$1 FOR UPDATE', [UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000'])).rows[0];
      if (!r) throw notFound('Request');
      if (r.status !== 'pending') throw new AppError('REQUEST_DECIDED', 409, 'This request was already decided');
      if (!accept && !clean(note)) throw bad('note', 'Say why the request is refused');
      if (accept && r.kind === 'delete') {
        await this.people.eraseStudentIn(db, c, t, r.student_id);
      }
      await db.query('UPDATE privacy_requests SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1', [id, accept ? 'done' : 'rejected', c.sub, clean(note) ?? null]);
      await audit(db, t, c.sub, accept ? 'privacy.completed' : 'privacy.rejected', { request_id: id, student_id: r.student_id, kind: r.kind });
      return this.one(db, id);
    });
  }
}
