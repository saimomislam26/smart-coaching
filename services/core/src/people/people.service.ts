import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { AppError, JwtClaims, assertStudentAccess, branchAllowed, enqueueEvent, notFound, paged, parsePage, studentIdFilter, withTenant } from '../lib';
import { DB } from '../db-schema';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { AUTH_PROVISIONER, AuthProvisioner } from '../tenant/auth-provisioner';
import { assertFeature, assertRoom } from '../tenant/plan-guard';
import { formatCode, nextSeq } from './code';
import { audit } from './audit';
import { emitStudentSnapshot, enrollmentSnapshot } from './snapshots';
import { Row, UUID, bad, clean, like, own, phoneOf } from './util';

const STUDENT_FIELDS = ['name', 'phone', 'email', 'gender', 'date_of_birth', 'address', 'school_name', 'notes', 'branch_id', 'class_id', 'photo_url'];
const DEFAULT_STUDENT_FORMAT = 'STU-{YYYY}-{SEQ:4}';
const DEFAULT_TEACHER_FORMAT = 'TCH-{SEQ:3}';
const STUDENT_COLS = `s.*, to_char(s.date_of_birth,'YYYY-MM-DD') AS date_of_birth`;

@Injectable()
export class PeopleService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(AUTH_PROVISIONER) private auth: AuthProvisioner) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, (db) => fn(db, t));
  }
  private emit(db: PoolClient, c: JwtClaims, t: string, type: string, payload: object) {
    return enqueueEvent(db, { type, tenantId: t, actorId: c.sub, payload: { tenant_id: t, ...payload } }, DB.schema);
  }
  private async format(db: PoolClient, key: 'student_id' | 'teacher_id', fallback: string) {
    const r = (await db.query("SELECT value FROM tenant_settings WHERE key='numbering.formats'")).rows[0];
    return (r?.value?.[key] as string | undefined) ?? fallback;
  }
  private async newCode(db: PoolClient, t: string, kind: 'student' | 'teacher') {
    const fmt = kind === 'student' ? await this.format(db, 'student_id', DEFAULT_STUDENT_FORMAT) : await this.format(db, 'teacher_id', DEFAULT_TEACHER_FORMAT);
    const now = new Date(); const year = fmt.includes('{YYYY') ? now.getFullYear() : 0;
    for (let i = 0; i < 20; i++) {                         // skip numbers somebody typed by hand
      const code = formatCode(fmt, await nextSeq(db, t, kind, year), now);
      const table = kind === 'student' ? 'students' : 'teachers'; const col = kind === 'student' ? 'student_code' : 'teacher_code';
      if (!(await db.query(`SELECT 1 FROM ${table} WHERE lower(${col})=lower($1) AND deleted_at IS NULL`, [code])).rowCount) return code;
    }
    throw new AppError('CODE_GENERATION_FAILED', 500, 'Could not generate a free ID');
  }

  // ---- data scope: guardians/students see only their own, a teacher only students of batches they teach, branch-scoped staff only their branches ----
  private teacherTaught = (alias: string, n: number) => `EXISTS (SELECT 1 FROM enrollments e JOIN batch_teachers bt ON bt.batch_id=e.batch_id JOIN teachers th ON th.id=bt.teacher_id AND th.user_id=$${n} WHERE e.student_id=${alias}.id AND e.status='approved')`;
  private scopeWhere(c: JwtClaims, args: unknown[], alias = 's'): string[] {
    const w: string[] = [];
    const ids = studentIdFilter(c); if (ids) { args.push(ids); w.push(`${alias}.id = ANY($${args.length})`); }
    if (c.user_type === 'teacher') { args.push(c.sub); w.push(this.teacherTaught(alias, args.length)); }
    if ((c.branch_ids ?? []).length) { args.push(c.branch_ids); w.push(`${alias}.branch_id = ANY($${args.length})`); }
    return w;
  }
  private async assertStudentScope(db: PoolClient, c: JwtClaims, id: string) {
    assertStudentAccess(c, id);
    const args: unknown[] = [id]; const w = this.scopeWhere(c, args);
    if (w.length && !(await db.query(`SELECT 1 FROM students s WHERE s.id=$1 AND ${w.join(' AND ')}`, args)).rowCount) throw notFound('Student');
  }

  // ================= students =================
  private async checkStudent(db: PoolClient, d: Row) {
    if (d.branch_id) await own(db, 'branches', d.branch_id, 'Branch', 'branch_id');
    if (d.class_id) await own(db, 'classes', d.class_id, 'Class', 'class_id');
    if (d.date_of_birth && new Date(d.date_of_birth) > new Date()) throw bad('date_of_birth', 'Date of birth cannot be in the future');
  }
  private async studentRow(db: PoolClient, id: string) {
    const s = UUID.test(id) ? (await db.query(`SELECT ${STUDENT_COLS}, c.name AS class_name, b.name AS branch_name FROM students s LEFT JOIN classes c ON c.id=s.class_id LEFT JOIN branches b ON b.id=s.branch_id WHERE s.id=$1 AND s.deleted_at IS NULL`, [id])).rows[0] : null;
    if (!s) throw notFound('Student');
    return s;
  }

  /** WHERE parts for the student filters + the caller's data scope (shared by the list and the export). `null` = the filter can match nothing. */
  studentFilter(c: JwtClaims, q: Row, args: unknown[]): string[] | null {
    const where = ['s.deleted_at IS NULL'];
    where.push(...this.scopeWhere(c, args));
    for (const f of ['class_id', 'branch_id'] as const) if (q[f]) { if (!UUID.test(q[f])) return null; args.push(q[f]); where.push(`s.${f}=$${args.length}`); }
    if (q.status) { args.push(String(q.status).split(',')); where.push(`s.status = ANY($${args.length})`); }
    if (q.batch_id) { if (!UUID.test(q.batch_id)) return null; args.push(q.batch_id); where.push(`EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id=s.id AND e.batch_id=$${args.length} AND e.status='approved')`); }
    if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); const n = args.length; where.push(`(lower(s.name) LIKE $${n} ESCAPE '\\' OR s.phone LIKE $${n} ESCAPE '\\' OR lower(s.student_code) LIKE $${n} ESCAPE '\\')`); }
    return where;
  }
  /** Throws 404 unless this student is inside the caller's data scope (used by bulk actions). */
  inScope(c: JwtClaims, id: string) { return this.run(c, async (db) => { await this.assertStudentScope(db, c, id); await this.studentRow(db, id); }); }

  async listStudents(c: JwtClaims, q: Row = {}) {
    return this.run(c, async (db) => {
      const args: unknown[] = []; const p = parsePage(q, 100);
      const where = this.studentFilter(c, q, args); if (!where) return paged([], 0, p);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM students s WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT ${STUDENT_COLS}, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC, s.name LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  async createStudent(c: JwtClaims, d: Row) { return this.run(c, async (db, t) => this.studentDetail(db, await this.insertStudent(db, c, t, d))); }
  /** Inserts one student inside the caller's transaction and returns the new id (the bulk import wraps a chunk of rows in one transaction). */
  async insertStudent(db: PoolClient, c: JwtClaims, t: string, d: Row): Promise<string> {
    {
      await assertRoom(db, t, 'students', c);                          // the plan's student number
      d = { ...d, phone: phoneOf(d.phone) }; await this.checkStudent(db, d);
      const g = d.guardian as Row | undefined;
      if (g) { g.phone = phoneOf(g.phone, 'guardian.phone'); if (g.guardian_id) await own(db, 'guardians', g.guardian_id, 'Guardian', 'guardian.guardian_id'); else if (!g.name) throw bad('guardian.name', 'Guardian name is required'); }
      const code = await this.newCode(db, t, 'student');
      const cols = STUDENT_FIELDS.filter((k) => d[k] !== undefined);
      const id = (await db.query(`INSERT INTO students(tenant_id,student_code${cols.map((k) => ',' + k).join('')}) VALUES ($1,$2${cols.map((_, i) => `,$${i + 3}`).join('')}) RETURNING id`,
        [t, code, ...cols.map((k) => clean(d[k]))])).rows[0].id;
      if (g) {
        const gid = g.guardian_id ?? (await db.query('INSERT INTO guardians(tenant_id,name,phone,email) VALUES ($1,$2,$3,$4) RETURNING id', [t, String(g.name).trim(), g.phone, clean(g.email) ?? null])).rows[0].id;
        await this.link(db, c, t, id, gid, g.relation ?? 'guardian', true);
      }
      await this.emit(db, c, t, 'student.created', { student_id: id, student_code: code });
      await emitStudentSnapshot(db, t, c.sub, id);
      return id as string;
    }
  }

  private async studentDetail(db: PoolClient, id: string) {
    const s = await this.studentRow(db, id);
    s.guardians = (await db.query(`SELECT g.id, g.name, g.phone, g.email, sg.relation, sg.is_primary, (g.user_id IS NOT NULL) AS has_account FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id WHERE sg.student_id=$1 AND g.deleted_at IS NULL ORDER BY sg.is_primary DESC, g.name`, [id])).rows;
    s.enrollments = (await db.query(`SELECT e.id, e.status, e.kind, e.batch_id, b.name AS batch_name, b.code AS batch_code FROM enrollments e JOIN batches b ON b.id=e.batch_id WHERE e.student_id=$1 ORDER BY e.created_at DESC`, [id])).rows;
    return s;
  }
  getStudent(c: JwtClaims, id: string) { return this.run(c, async (db) => { await this.assertStudentScope(db, c, id); return this.studentDetail(db, id); }); }

  async updateStudent(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db, t) => {
      await this.assertStudentScope(db, c, id);
      if (d.phone !== undefined) d = { ...d, phone: phoneOf(d.phone) };
      await this.checkStudent(db, d);
      if (d.branch_id && !branchAllowed(c, d.branch_id)) throw new AppError('FORBIDDEN', 403, 'You cannot move a student to a branch outside your scope');
      const cols = STUDENT_FIELDS.filter((k) => d[k] !== undefined);
      if (cols.length) await db.query(`UPDATE students SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => clean(d[k]))]);
      if (cols.length) await emitStudentSnapshot(db, t, c.sub, id);
      return this.studentDetail(db, id);
    });
  }

  async setStudentStatus(c: JwtClaims, id: string, status: string) {
    return this.run(c, async (db, t) => {
      await this.studentRow(db, id);
      await db.query('UPDATE students SET status=$2, updated_at=now() WHERE id=$1', [id, status]);
      if (status !== 'active') {                           // an inactive student cannot hold a pending request
        const open = await db.query("UPDATE enrollments SET status='cancelled', updated_at=now() WHERE student_id=$1 AND status='requested' RETURNING id", [id]);
        for (const r of open.rows) await db.query("INSERT INTO enrollment_history(tenant_id,enrollment_id,from_status,to_status,actor_id,note) VALUES ($1,$2,'requested','cancelled',$3,$4)", [t, r.id, c.sub, `Student marked ${status}`]);
        for (const r of open.rows) {
          const snapshot = await enrollmentSnapshot(db, r.id);
          await this.emit(db, c, t, 'enrollment.cancelled', { enrollment_id: r.id, student_id: id, batch_id: snapshot.batch_id, kind: snapshot.kind, snapshot });
        }
      }
      await this.emit(db, c, t, 'student.status.changed', { student_id: id, status });
      await emitStudentSnapshot(db, t, c.sub, id);
      return this.studentDetail(db, id);
    });
  }

  async regenerateQr(c: JwtClaims, id: string) {
    return this.run(c, async (db) => {
      await this.studentRow(db, id);
      await db.query('UPDATE students SET qr_token=$2, updated_at=now() WHERE id=$1', [id, randomBytes(18).toString('hex')]);
      return this.studentDetail(db, id);
    });
  }

  /** Erasure for a privacy request: the student is removed (as in deleteStudent) and the personal details are blanked. Money records stay in Billing. */
  async eraseStudentIn(db: PoolClient, c: JwtClaims, t: string, id: string) {
    await this.removeStudentIn(db, c, t, id);
    await db.query("UPDATE students SET name='Removed student', phone=NULL, email=NULL, address=NULL, school_name=NULL, notes=NULL, date_of_birth=NULL, gender=NULL, photo_url=NULL, photo_file_id=NULL, qr_token=replace(gen_random_uuid()::text,'-',''), updated_at=now() WHERE id=$1", [id]);
    await audit(db, t, c.sub, 'students.erased', { student_id: id });
    await emitStudentSnapshot(db, t, c.sub, id);
  }

  async deleteStudent(c: JwtClaims, id: string) {
    await this.run(c, (db, t) => this.removeStudentIn(db, c, t, id));
  }

  private async removeStudentIn(db: PoolClient, c: JwtClaims, t: string, id: string) {
    {
      await this.studentRow(db, id);
      if ((await db.query("SELECT 1 FROM enrollments WHERE student_id=$1 AND status IN ('requested','approved') LIMIT 1", [id])).rowCount) throw new AppError('STUDENT_HAS_ENROLLMENTS', 409, 'This student is still enrolled or has a pending request — withdraw first');
      const links = (await db.query('SELECT g.id, g.user_id FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id WHERE sg.student_id=$1', [id])).rows;
      await db.query('DELETE FROM student_guardians WHERE student_id=$1', [id]);
      await db.query("UPDATE waiting_list SET status='removed' WHERE student_id=$1 AND status='waiting'", [id]);
      await db.query('UPDATE students SET deleted_at=now() WHERE id=$1', [id]);
      await audit(db, t, c.sub, 'students.deleted', { student_id: id });
      await emitStudentSnapshot(db, t, c.sub, id);
      for (const g of links) await this.emit(db, c, t, 'guardian.link.changed', { guardian_id: g.id, guardian_user_id: g.user_id, student_id: id, linked: false });
    }
  }


  // ================= sign-in accounts (3.4, 3.5) =================
  /**
   * Invites a guardian or teacher to sign in: Auth creates the login (or re-sends the code while it is still pending) and sends the
   * invite; then the Core record remembers the account. For a guardian every existing student link is announced again so Auth
   * can fill the child list of their token.
   */
  private async invite(c: JwtClaims, kind: 'guardian' | 'teacher' | 'student', id: string) {
    const t = tenantOf(c);
    await this.run(c, (db) => assertFeature(db, t, 'portal_logins', c));
    const rec = await this.run(c, (db) => kind === 'guardian' ? this.guardianRow(db, id) : kind === 'teacher' ? this.teacherRow(db, id) : this.studentRow(db, id));
    if (!rec.phone && !rec.email) throw bad('phone', 'Add a phone number or an email first — the invite is sent there');
    const r = await this.auth.inviteUser({ tenant_id: t, user_type: kind, profile_ref_id: id, display_name: rec.name, phone: rec.phone ?? undefined, email: rec.email ?? undefined });
    await this.run(c, async (db) => {
      await db.query(`UPDATE ${kind === 'guardian' ? 'guardians' : kind === 'teacher' ? 'teachers' : 'students'} SET user_id=$2, updated_at=now() WHERE id=$1`, [id, r.user_id]);
      if (kind === 'guardian') for (const s of rec.students) await this.emit(db, c, t, 'guardian.link.changed', { guardian_id: id, guardian_user_id: r.user_id, student_id: s.id, linked: true });
    });
    return { [`${kind}_id`]: id, user_id: r.user_id, status: r.status, resent: r.resent };
  }
  inviteGuardian(c: JwtClaims, id: string) { return this.invite(c, 'guardian', id); }
  inviteTeacher(c: JwtClaims, id: string) { return this.invite(c, 'teacher', id); }
  inviteStudent(c: JwtClaims, id: string) { return this.invite(c, 'student', id); }

  /** A student signed in with their own login: their own record and batches (read live: the record must still exist and point at this account). */
  async me(c: JwtClaims) {
    if (c.user_type !== 'student' || !c.profile_ref_id) throw new AppError('FORBIDDEN', 403, 'This is for student accounts');
    return this.run(c, async (db) => {
      const ok = UUID.test(c.profile_ref_id!) && (await db.query('SELECT 1 FROM students WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [c.profile_ref_id, c.sub])).rowCount;
      if (!ok) throw notFound('Student');
      const s = await this.studentDetail(db, c.profile_ref_id!);
      delete s.notes; delete s.qr_token; delete s.address;               // staff-only / private
      s.guardians = s.guardians.map((g: Row) => ({ name: g.name, relation: g.relation, is_primary: g.is_primary }));
      s.enrollments = s.enrollments.filter((e: Row) => e.status === 'approved' || e.status === 'requested');
      return s;
    });
  }

  // ================= guardian self service: only the children linked to MY account =================
  // The link is read from the database (not the token) so an unlink works at once, even before the token expires.
  private requireGuardian(c: JwtClaims) {
    if (c.user_type !== 'guardian') throw new AppError('FORBIDDEN', 403, 'This is for guardian accounts');
  }
  async myChildren(c: JwtClaims) {
    this.requireGuardian(c);
    return this.run(c, async (db) => {
      const rows = (await db.query(`SELECT s.id, s.student_code, s.name, s.status, s.photo_url, s.class_id, c.name AS class_name, sg.relation, sg.is_primary,
          (SELECT coalesce(json_agg(json_build_object('id', b.id, 'name', b.name, 'code', b.code) ORDER BY b.name),'[]'::json)
             FROM enrollments e JOIN batches b ON b.id=e.batch_id WHERE e.student_id=s.id AND e.status='approved') AS batches
        FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id AND g.user_id=$1 AND g.deleted_at IS NULL
        JOIN students s ON s.id=sg.student_id AND s.deleted_at IS NULL LEFT JOIN classes c ON c.id=s.class_id ORDER BY s.name`, [c.sub])).rows;
      return { data: rows };
    });
  }
  async myChild(c: JwtClaims, id: string) {
    this.requireGuardian(c);
    return this.run(c, async (db) => {
      const linked = UUID.test(id) && (await db.query(`SELECT 1 FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id WHERE g.user_id=$1 AND g.deleted_at IS NULL AND sg.student_id=$2`, [c.sub, id])).rowCount;
      if (!linked) throw new AppError('GUARDIAN_NOT_LINKED', 403, 'This student is not linked to your account');
      const s = await this.studentDetail(db, id);
      delete s.notes; delete s.qr_token;                              // staff-only fields
      s.guardians = s.guardians.map((g: Row) => ({ name: g.name, relation: g.relation, is_primary: g.is_primary }));   // no other guardian's contact details
      return s;
    });
  }

  // ================= guardians =================
  private async guardianRow(db: PoolClient, id: string) {
    const g = UUID.test(id) ? (await db.query('SELECT * FROM guardians WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0] : null;
    if (!g) throw notFound('Guardian');
    g.students = (await db.query(`SELECT s.id, s.name, s.student_code, sg.relation, sg.is_primary FROM student_guardians sg JOIN students s ON s.id=sg.student_id WHERE sg.guardian_id=$1 AND s.deleted_at IS NULL ORDER BY s.name`, [id])).rows;
    return g;
  }
  async listGuardians(c: JwtClaims, q: Row = {}) {
    return this.run(c, async (db) => {
      const where = ['deleted_at IS NULL']; const args: unknown[] = []; const p = parsePage(q, 100);
      if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); where.push(`(lower(name) LIKE $1 ESCAPE '\\' OR phone LIKE $1 ESCAPE '\\')`); }
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM guardians WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT g.*, (SELECT count(*)::int FROM student_guardians sg WHERE sg.guardian_id=g.id) AS student_count FROM guardians g WHERE ${where.join(' AND ')} ORDER BY name LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }
  async createGuardian(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      const r = await db.query('INSERT INTO guardians(tenant_id,name,phone,email,occupation,address) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [t, d.name.trim(), phoneOf(d.phone), clean(d.email) ?? null, clean(d.occupation) ?? null, clean(d.address) ?? null]);
      return this.guardianRow(db, r.rows[0].id);
    });
  }
  getGuardian(c: JwtClaims, id: string) { return this.run(c, (db) => this.guardianRow(db, id)); }
  async updateGuardian(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db, t) => {
      const before = await this.guardianRow(db, id);
      if (d.phone !== undefined) d = { ...d, phone: phoneOf(d.phone) };
      const cols = ['name', 'phone', 'email', 'occupation', 'address'].filter((k) => d[k] !== undefined);
      if (cols.length) await db.query(`UPDATE guardians SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => clean(d[k]))]);
      if (cols.includes('phone')) for (const s of before.students) await emitStudentSnapshot(db, t, c.sub, s.id);
      return this.guardianRow(db, id);
    });
  }
  async deleteGuardian(c: JwtClaims, id: string) {
    await this.run(c, async (db, t) => {
      const g = await this.guardianRow(db, id);
      await db.query('DELETE FROM student_guardians WHERE guardian_id=$1', [id]);
      await db.query('UPDATE guardians SET deleted_at=now() WHERE id=$1', [id]);
      for (const s of g.students) await this.emit(db, c, t, 'guardian.link.changed', { guardian_id: id, guardian_user_id: g.user_id, student_id: s.id, linked: false });
      for (const s of g.students) await emitStudentSnapshot(db, t, c.sub, s.id);
    });
  }

  private async link(db: PoolClient, c: JwtClaims, t: string, studentId: string, guardianId: string, relation: string, primary: boolean) {
    if (primary) await db.query('UPDATE student_guardians SET is_primary=false WHERE student_id=$1', [studentId]);
    await db.query(`INSERT INTO student_guardians(tenant_id,student_id,guardian_id,relation,is_primary) VALUES ($1,$2,$3,$4,$5)
                    ON CONFLICT (student_id,guardian_id) DO UPDATE SET relation=EXCLUDED.relation, is_primary=EXCLUDED.is_primary`, [t, studentId, guardianId, relation, primary]);
    const g = (await db.query('SELECT user_id FROM guardians WHERE id=$1', [guardianId])).rows[0];
    await this.emit(db, c, t, 'guardian.link.changed', { guardian_id: guardianId, guardian_user_id: g?.user_id ?? null, student_id: studentId, linked: true });
    await emitStudentSnapshot(db, t, c.sub, studentId);
  }
  async linkGuardian(c: JwtClaims, studentId: string, d: Row) {
    return this.run(c, async (db, t) => {
      await this.studentRow(db, studentId);
      await own(db, 'guardians', d.guardian_id, 'Guardian', 'guardian_id');
      const has = (await db.query('SELECT count(*)::int n FROM student_guardians WHERE student_id=$1', [studentId])).rows[0].n;
      await this.link(db, c, t, studentId, d.guardian_id, d.relation ?? 'guardian', d.is_primary ?? has === 0);
      return this.studentDetail(db, studentId);
    });
  }
  async unlinkGuardian(c: JwtClaims, studentId: string, guardianId: string) {
    return this.run(c, async (db, t) => {
      await this.studentRow(db, studentId);
      const r = await db.query('DELETE FROM student_guardians WHERE student_id=$1 AND guardian_id=$2 RETURNING 1', [studentId, UUID.test(guardianId) ? guardianId : '00000000-0000-0000-0000-000000000000']);
      if (!r.rowCount) throw notFound('Guardian link');
      const g = (await db.query('SELECT user_id FROM guardians WHERE id=$1', [guardianId])).rows[0];
      await this.emit(db, c, t, 'guardian.link.changed', { guardian_id: guardianId, guardian_user_id: g?.user_id ?? null, student_id: studentId, linked: false });
      await emitStudentSnapshot(db, t, c.sub, studentId);
      return this.studentDetail(db, studentId);
    });
  }

  // ================= teachers =================
  private async checkTeacher(db: PoolClient, d: Row) {
    for (const id of d.subject_ids ?? []) await own(db, 'subjects', id, 'Subject', 'subject_ids');
    for (const id of d.branch_ids ?? []) await own(db, 'branches', id, 'Branch', 'branch_ids');
    for (const a of d.availability ?? []) if (String(a.end_time) <= String(a.start_time)) throw bad('availability', 'End time must be after start time');
  }
  private async writeTeacherSets(db: PoolClient, t: string, id: string, d: Row) {
    if (d.subject_ids) { await db.query('DELETE FROM teacher_subjects WHERE teacher_id=$1', [id]); for (const s of new Set<string>(d.subject_ids)) await db.query('INSERT INTO teacher_subjects(tenant_id,teacher_id,subject_id) VALUES ($1,$2,$3)', [t, id, s]); }
    if (d.branch_ids) { await db.query('DELETE FROM teacher_branches WHERE teacher_id=$1', [id]); for (const b of new Set<string>(d.branch_ids)) await db.query('INSERT INTO teacher_branches(tenant_id,teacher_id,branch_id) VALUES ($1,$2,$3)', [t, id, b]); }
    if (d.availability) { await db.query('DELETE FROM teacher_availability WHERE teacher_id=$1', [id]); for (const a of d.availability) await db.query('INSERT INTO teacher_availability(tenant_id,teacher_id,weekday,start_time,end_time) VALUES ($1,$2,$3,$4,$5)', [t, id, a.weekday, a.start_time, a.end_time]); }
  }
  private async teacherRow(db: PoolClient, id: string) {
    const r = UUID.test(id) ? (await db.query(`SELECT t.*, to_char(t.joining_date,'YYYY-MM-DD') AS joining_date FROM teachers t WHERE t.id=$1 AND t.deleted_at IS NULL`, [id])).rows[0] : null;
    if (!r) throw notFound('Teacher');
    r.subjects = (await db.query('SELECT s.id, s.name FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=$1 ORDER BY s.name', [id])).rows;
    r.branches = (await db.query('SELECT b.id, b.name FROM teacher_branches tb JOIN branches b ON b.id=tb.branch_id WHERE tb.teacher_id=$1 ORDER BY b.name', [id])).rows;
    r.availability = (await db.query(`SELECT weekday, to_char(start_time,'HH24:MI') AS start_time, to_char(end_time,'HH24:MI') AS end_time FROM teacher_availability WHERE teacher_id=$1 ORDER BY weekday, start_time`, [id])).rows;
    return r;
  }
  async listTeachers(c: JwtClaims, q: Row = {}) {
    return this.run(c, async (db) => {
      const where = ['t.deleted_at IS NULL']; const args: unknown[] = []; const p = parsePage(q, 100);
      if (q.status) { args.push(String(q.status).split(',')); where.push(`t.status = ANY($${args.length})`); }
      if (q.employment_type) { args.push(q.employment_type); where.push(`t.employment_type=$${args.length}`); }
      if (q.subject_id) { if (!UUID.test(q.subject_id)) return paged([], 0, p); args.push(q.subject_id); where.push(`EXISTS (SELECT 1 FROM teacher_subjects ts WHERE ts.teacher_id=t.id AND ts.subject_id=$${args.length})`); }
      if (q.branch_id) { if (!UUID.test(q.branch_id)) return paged([], 0, p); args.push(q.branch_id); where.push(`EXISTS (SELECT 1 FROM teacher_branches tb WHERE tb.teacher_id=t.id AND tb.branch_id=$${args.length})`); }
      if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); const n = args.length; where.push(`(lower(t.name) LIKE $${n} ESCAPE '\\' OR t.phone LIKE $${n} ESCAPE '\\' OR lower(t.teacher_code) LIKE $${n} ESCAPE '\\')`); }
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM teachers t WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT t.*, to_char(t.joining_date,'YYYY-MM-DD') AS joining_date,
          (SELECT coalesce(json_agg(s.name ORDER BY s.name),'[]'::json) FROM teacher_subjects ts JOIN subjects s ON s.id=ts.subject_id WHERE ts.teacher_id=t.id) AS subject_names,
          (SELECT count(*)::int FROM batch_teachers bt JOIN batches b ON b.id=bt.batch_id AND b.deleted_at IS NULL AND b.status IN ('open','running') WHERE bt.teacher_id=t.id) AS batch_count
        FROM teachers t WHERE ${where.join(' AND ')} ORDER BY t.name LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }
  async createTeacher(c: JwtClaims, d: Row) { return this.run(c, async (db, t) => this.teacherRow(db, await this.insertTeacher(db, c, t, d))); }
  async insertTeacher(db: PoolClient, c: JwtClaims, t: string, d: Row): Promise<string> {
    {
      await assertRoom(db, t, 'teachers', c);
      d = { ...d, phone: phoneOf(d.phone) }; await this.checkTeacher(db, d);
      const code = await this.newCode(db, t, 'teacher');
      const id = (await db.query(`INSERT INTO teachers(tenant_id,teacher_code,name,phone,email,gender,qualification,bio,employment_type,joining_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,'full_time'),$10) RETURNING id`,
        [t, code, d.name.trim(), d.phone, clean(d.email) ?? null, d.gender ?? null, clean(d.qualification) ?? null, clean(d.bio) ?? null, d.employment_type ?? null, d.joining_date ?? null])).rows[0].id;
      await this.writeTeacherSets(db, t, id, d);
      await this.emit(db, c, t, 'teacher.created', { teacher_id: id });
      return id as string;
    }
  }
  getTeacher(c: JwtClaims, id: string) { return this.run(c, (db) => this.teacherRow(db, id)); }
  async updateTeacher(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db, t) => {
      await this.teacherRow(db, id);
      if (d.phone !== undefined) d = { ...d, phone: phoneOf(d.phone) };
      await this.checkTeacher(db, d);
      const cols = ['name', 'phone', 'email', 'gender', 'qualification', 'bio', 'employment_type', 'joining_date', 'status'].filter((k) => d[k] !== undefined);
      if (cols.length) await db.query(`UPDATE teachers SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => clean(d[k]))]);
      await this.writeTeacherSets(db, t, id, d);
      return this.teacherRow(db, id);
    });
  }
  async deleteTeacher(c: JwtClaims, id: string) {
    await this.run(c, async (db, t) => {
      await this.teacherRow(db, id);
      if ((await db.query(`SELECT 1 FROM batch_teachers bt JOIN batches b ON b.id=bt.batch_id AND b.deleted_at IS NULL AND b.status IN ('open','running','draft') WHERE bt.teacher_id=$1 LIMIT 1`, [id])).rowCount) throw new AppError('TEACHER_IN_USE', 409, 'This teacher is still assigned to a batch — remove the assignment first');
      await db.query('UPDATE teachers SET deleted_at=now() WHERE id=$1', [id]);
      await audit(db, t, c.sub, 'teachers.deleted', { teacher_id: id });
    });
  }

  /** Where a teacher stands: batches taught, students reached, hours/week available. */
  async workload(c: JwtClaims, id: string) {
    return this.run(c, async (db) => {
      await this.teacherRow(db, id);
      const batches = (await db.query(`SELECT b.id, b.name, b.code, b.status, bt.role, s.name AS subject_name,
          (SELECT count(*)::int FROM enrollments e WHERE e.batch_id=b.id AND e.status='approved') AS enrolled
        FROM batch_teachers bt JOIN batches b ON b.id=bt.batch_id AND b.deleted_at IS NULL AND b.status IN ('draft','open','running') LEFT JOIN subjects s ON s.id=bt.subject_id
        WHERE bt.teacher_id=$1 ORDER BY b.name`, [id])).rows;
      const avail = (await db.query('SELECT coalesce(sum(extract(epoch FROM end_time-start_time))/3600,0)::float h FROM teacher_availability WHERE teacher_id=$1', [id])).rows[0].h;
      return { teacher_id: id, batch_count: batches.length, student_count: batches.reduce((n, b) => n + b.enrolled, 0), available_hours_per_week: Math.round(avail * 10) / 10, batches };
    });
  }

  // ================= batch ↔ teacher =================
  async batchTeachers(c: JwtClaims, batchId: string) {
    return this.run(c, async (db) => {
      await own(db, 'batches', batchId, 'Batch');
      return (await db.query(`SELECT bt.teacher_id, t.name AS teacher_name, t.teacher_code, bt.subject_id, s.name AS subject_name, bt.role FROM batch_teachers bt JOIN teachers t ON t.id=bt.teacher_id LEFT JOIN subjects s ON s.id=bt.subject_id WHERE bt.batch_id=$1 ORDER BY bt.role, t.name`, [batchId])).rows;
    });
  }
  async setBatchTeachers(c: JwtClaims, batchId: string, items: Row[]) {
    await this.run(c, async (db, t) => {
      await own(db, 'batches', batchId, 'Batch');
      const seen = new Set<string>();
      for (const [i, it] of items.entries()) {
        await own(db, 'teachers', it.teacher_id, 'Teacher', `teachers[${i}].teacher_id`);
        if (it.subject_id) {
          await own(db, 'subjects', it.subject_id, 'Subject', `teachers[${i}].subject_id`);
          if (!(await db.query('SELECT 1 FROM batch_subjects WHERE batch_id=$1 AND subject_id=$2', [batchId, it.subject_id])).rowCount) throw bad(`teachers[${i}].subject_id`, 'That subject is not taught in this batch');
        }
        const k = `${it.teacher_id}:${it.subject_id ?? ''}`; if (seen.has(k)) throw bad(`teachers[${i}]`, 'Teacher listed twice for the same subject'); seen.add(k);
      }
      await db.query('DELETE FROM batch_teachers WHERE batch_id=$1', [batchId]);
      for (const it of items) await db.query('INSERT INTO batch_teachers(tenant_id,batch_id,teacher_id,subject_id,role) VALUES ($1,$2,$3,$4,$5)', [t, batchId, it.teacher_id, it.subject_id ?? null, it.role ?? 'primary']);
    });
    return this.batchTeachers(c, batchId);
  }
  /** The batch's approved students. With `limit` the answer is paged (`page`, search `q` by name / code / phone); without it the plain list (at most 500). */
  async batchStudents(c: JwtClaims, batchId: string, q: Row = {}) {
    return this.run(c, async (db) => {
      await own(db, 'batches', batchId, 'Batch');
      if (c.user_type === 'teacher' && !(await db.query('SELECT 1 FROM batch_teachers bt JOIN teachers th ON th.id=bt.teacher_id WHERE bt.batch_id=$1 AND th.user_id=$2', [batchId, c.sub])).rowCount) throw notFound('Batch');
      const args: unknown[] = [batchId]; const where = ["e.batch_id=$1", "e.status='approved'"];
      if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); const n = args.length; where.push(`(lower(s.name) LIKE $${n} ESCAPE '\' OR s.phone LIKE $${n} ESCAPE '\' OR lower(s.student_code) LIKE $${n} ESCAPE '\')`); }
      const from = `FROM enrollments e JOIN students s ON s.id=e.student_id WHERE ${where.join(' AND ')}`;
      const cols = 's.id, s.name, s.student_code, s.phone, e.id AS enrollment_id, e.kind';
      if (q.limit === undefined) return (await db.query(`SELECT ${cols} ${from} ORDER BY s.name, s.id LIMIT 500`, args)).rows;
      const p = parsePage(q, 50);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 ${from} LIMIT 10001) c`, args)).rows[0].n;
      return paged((await db.query(`SELECT ${cols} ${from} ORDER BY s.name, s.id LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows, total, p);
    });
  }
}
