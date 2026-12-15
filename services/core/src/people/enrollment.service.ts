import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, assertStudentAccess, enqueueEvent, notFound, paged, parsePage, studentIdFilter, withTenant } from '../lib';
import { DB } from '../db-schema';
import { assertFeature } from '../tenant/plan-guard';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { Row, UUID, bad, like, own } from './util';
import { audit } from './audit';
import { enrollmentSnapshot } from './snapshots';

/** Where an enrollment may go from each status (approval is mandatory: nothing starts as approved). */
export const ENROLLMENT_FLOW: Record<string, string[]> = {
  requested: ['approved', 'rejected', 'cancelled'], approved: ['withdrawn', 'transferred'],
  rejected: [], cancelled: [], withdrawn: [], transferred: [],
};
const LIVE_BATCH = ['open', 'running'];

@Injectable()
export class EnrollmentService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, (db) => fn(db, t));
  }
  private async rules(db: PoolClient) {
    const v = (await db.query("SELECT value FROM tenant_settings WHERE key='enrollment.rules'")).rows[0]?.value ?? {};
    return { allow_waitlist: v.allow_waitlist !== false, max_batches_per_student: (v.max_batches_per_student as number | undefined) ?? null };
  }
  private async history(db: PoolClient, c: JwtClaims, t: string, id: string, from: string | null, to: string, note?: string | null) {
    await db.query('INSERT INTO enrollment_history(tenant_id,enrollment_id,from_status,to_status,actor_id,note) VALUES ($1,$2,$3,$4,$5,$6)', [t, id, from, to, c.sub, note ?? null]);
  }
  private async emit(db: PoolClient, c: JwtClaims, t: string, type: string, e: Row, extra: object = {}) {
    const snapshot = await enrollmentSnapshot(db, e.id);                 // read after the change, whatever `e` still says
    return enqueueEvent(db, { type, tenantId: t, actorId: c.sub, payload: { tenant_id: t, enrollment_id: e.id, student_id: e.student_id, batch_id: e.batch_id, kind: e.kind, snapshot, ...extra } }, DB.schema);
  }
  private async row(db: PoolClient, id: string, lock = false) {
    const e = UUID.test(id) ? (await db.query(
      `SELECT e.*, to_char(e.start_date,'YYYY-MM-DD') AS start_date, to_char(e.end_date,'YYYY-MM-DD') AS end_date, s.name AS student_name, s.student_code, b.name AS batch_name, b.code AS batch_code
         FROM enrollments e JOIN students s ON s.id=e.student_id JOIN batches b ON b.id=e.batch_id WHERE e.id=$1 ${lock ? 'FOR UPDATE OF e' : ''}`, [id])).rows[0] : null;
    if (!e) throw notFound('Enrollment');
    return e;
  }
  private async detail(db: PoolClient, id: string) {
    const e = await this.row(db, id);
    e.history = (await db.query('SELECT from_status, to_status, actor_id, note, at FROM enrollment_history WHERE enrollment_id=$1 ORDER BY id', [id])).rows;
    return e;
  }
  /** Seats taken = approved enrollments. The batch row is locked so two approvals cannot both take the last seat. */
  private async seats(db: PoolClient, batchId: string, lock: boolean) {
    const b = (await db.query(`SELECT id, name, status, capacity FROM batches WHERE id=$1 AND deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [batchId])).rows[0];
    if (!b) throw notFound('Batch');
    const enrolled = (await db.query("SELECT count(*)::int n FROM enrollments WHERE batch_id=$1 AND status='approved'", [batchId])).rows[0].n;
    return { ...b, enrolled, full: b.capacity !== null && enrolled >= b.capacity };
  }
  private async assertCanRequest(db: PoolClient, d: Row) {
    const st = (await db.query('SELECT status FROM students WHERE id=$1 AND deleted_at IS NULL', [d.student_id])).rows[0];
    if (!st) throw bad('student_id', 'Student not found');
    if (st.status !== 'active') throw new AppError('STUDENT_NOT_ACTIVE', 422, `The student is ${st.status} and cannot be enrolled`);
    const b = await this.seats(db, d.batch_id, false);
    if (!LIVE_BATCH.includes(b.status)) throw new AppError('BATCH_NOT_OPEN', 422, `The batch is ${b.status} — only open or running batches take students`);
    if ((await db.query("SELECT 1 FROM enrollments WHERE student_id=$1 AND batch_id=$2 AND status IN ('requested','approved')", [d.student_id, d.batch_id])).rowCount) throw new AppError('ENROLLMENT_EXISTS', 409, 'This student already has a request or seat in this batch');
    if (b.full) throw new AppError('BATCH_FULL', 409, 'This batch is full — add the student to its waiting list');
    const r = await this.rules(db);
    if (d.kind === 'regular' && r.max_batches_per_student) {
      const n = (await db.query("SELECT count(*)::int n FROM enrollments WHERE student_id=$1 AND kind='regular' AND status IN ('requested','approved')", [d.student_id])).rows[0].n;
      if (n >= r.max_batches_per_student) throw new AppError('MAX_BATCHES_REACHED', 422, `A student can join at most ${r.max_batches_per_student} batches`);
    }
  }
  private checkDates(d: Row) {
    if (d.kind !== 'regular' && !d.end_date) throw bad('end_date', 'A trial or temporary enrollment needs an end date');
    if (d.start_date && d.end_date && d.end_date < d.start_date) throw bad('end_date', 'End date cannot be before the start date');
  }

  private async create(db: PoolClient, c: JwtClaims, t: string, d: Row, from?: string) {
    d = { ...d, kind: d.kind ?? 'regular' }; this.checkDates(d);
    await this.assertCanRequest(db, d);
    const id = (await db.query(`INSERT INTO enrollments(tenant_id,student_id,batch_id,kind,start_date,end_date,note,requested_by,from_enrollment_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [t, d.student_id, d.batch_id, d.kind, d.start_date ?? null, d.end_date ?? null, d.note ?? null, c.sub, from ?? null])).rows[0].id;
    await this.history(db, c, t, id, null, 'requested', d.note);
    await this.emit(db, c, t, 'enrollment.requested', { id, student_id: d.student_id, batch_id: d.batch_id, kind: d.kind });
    return id;
  }
  async request(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      await own(db, 'students', d.student_id, 'Student', 'student_id');
      await own(db, 'batches', d.batch_id, 'Batch', 'batch_id');
      return this.detail(db, await this.create(db, c, t, d));
    });
  }

  async list(c: JwtClaims, q: Row = {}) {
    return this.run(c, async (db) => {
      const where: string[] = []; const args: unknown[] = []; const p = parsePage(q, 100);
      const ids = studentIdFilter(c); if (ids) { args.push(ids); where.push(`e.student_id = ANY($${args.length})`); }
      for (const f of ['batch_id', 'student_id'] as const) if (q[f]) { if (!UUID.test(q[f])) return paged([], 0, p); args.push(q[f]); where.push(`e.${f}=$${args.length}`); }
      for (const f of ['status', 'kind'] as const) if (q[f]) { args.push(String(q[f]).split(',')); where.push(`e.${f} = ANY($${args.length})`); }
      const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM enrollments e ${w} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT e.id, e.student_id, e.batch_id, e.kind, e.status, e.note, e.created_at, e.decided_at, s.name AS student_name, s.student_code, b.name AS batch_name, b.code AS batch_code
        FROM enrollments e JOIN students s ON s.id=e.student_id JOIN batches b ON b.id=e.batch_id ${w} ORDER BY (e.status='requested') DESC, e.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }
  get(c: JwtClaims, id: string) { return this.run(c, async (db) => { const e = await this.detail(db, id); assertStudentAccess(c, e.student_id); return e; }); }

  private async move(db: PoolClient, c: JwtClaims, t: string, e: Row, to: string, note?: string) {
    if (!ENROLLMENT_FLOW[e.status].includes(to)) throw new AppError('INVALID_STATUS_CHANGE', 422, `An enrollment that is ${e.status} cannot become ${to}`);
    await db.query('UPDATE enrollments SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4, updated_at=now() WHERE id=$1', [e.id, to, c.sub, note ?? null]);
    await this.history(db, c, t, e.id, e.status, to, note);
    await audit(db, t, c.sub, `enrollment.${to}`, { enrollment_id: e.id, student_id: e.student_id, batch_id: e.batch_id, before: { status: e.status }, after: { status: to }, note: note ?? null });
  }

  async approve(c: JwtClaims, id: string, note?: string) {
    return this.run(c, async (db, t) => {
      const e = await this.row(db, id, true);
      if (e.status !== 'requested') throw new AppError('INVALID_STATUS_CHANGE', 422, `An enrollment that is ${e.status} cannot become approved`);
      const b = await this.seats(db, e.batch_id, true);
      if (!LIVE_BATCH.includes(b.status)) throw new AppError('BATCH_NOT_OPEN', 422, `The batch is ${b.status} — only open or running batches take students`);
      if (b.full) throw new AppError('BATCH_FULL', 409, 'This batch is full — no seat left to approve into');
      const st = (await db.query('SELECT status FROM students WHERE id=$1 AND deleted_at IS NULL', [e.student_id])).rows[0];
      if (st?.status !== 'active') throw new AppError('STUDENT_NOT_ACTIVE', 422, 'The student is not active');
      await this.move(db, c, t, e, 'approved', note);
      await this.emit(db, c, t, 'enrollment.approved', e);
      return this.detail(db, id);
    });
  }
  async reject(c: JwtClaims, id: string, note?: string) { return this.simple(c, id, 'rejected', 'enrollment.rejected', note); }
  async cancel(c: JwtClaims, id: string, note?: string) { return this.simple(c, id, 'cancelled', 'enrollment.cancelled', note); }
  async withdraw(c: JwtClaims, id: string, note?: string) { return this.simple(c, id, 'withdrawn', 'enrollment.withdrawn', note); }
  private simple(c: JwtClaims, id: string, to: string, evt: string, note?: string) {
    return this.run(c, async (db, t) => {
      const e = await this.row(db, id, true);
      await this.move(db, c, t, e, to, note);
      await this.emit(db, c, t, evt, e);
      return this.detail(db, id);
    });
  }

  /** Move an approved student to another batch: the old seat is released and the new one granted in one step. */
  async transfer(c: JwtClaims, id: string, toBatchId: string, note?: string) {
    return this.run(c, async (db, t) => {
      await own(db, 'batches', toBatchId, 'Batch', 'to_batch_id');
      const e = await this.row(db, id, true);
      if (e.status !== 'approved') throw new AppError('INVALID_STATUS_CHANGE', 422, `An enrollment that is ${e.status} cannot be transferred`);
      if (e.batch_id === toBatchId) throw bad('to_batch_id', 'Choose a different batch');
      const b = await this.seats(db, toBatchId, true);
      if (!LIVE_BATCH.includes(b.status)) throw new AppError('BATCH_NOT_OPEN', 422, `The target batch is ${b.status}`);
      if (b.full) throw new AppError('BATCH_FULL', 409, 'The target batch is full');
      if ((await db.query("SELECT 1 FROM enrollments WHERE student_id=$1 AND batch_id=$2 AND status IN ('requested','approved')", [e.student_id, toBatchId])).rowCount) throw new AppError('ENROLLMENT_EXISTS', 409, 'The student already has a request or seat in the target batch');
      await this.move(db, c, t, e, 'transferred', note);
      const nid = (await db.query(`INSERT INTO enrollments(tenant_id,student_id,batch_id,kind,status,start_date,end_date,note,requested_by,decided_by,decided_at,from_enrollment_id) VALUES ($1,$2,$3,$4,'approved',$5,$6,$7,$8,$8,now(),$9) RETURNING id`,
        [t, e.student_id, toBatchId, e.kind, e.start_date, e.end_date, note ?? null, c.sub, id])).rows[0].id;
      await this.history(db, c, t, nid, null, 'approved', `Transferred from ${e.batch_name}`);
      await this.emit(db, c, t, 'enrollment.transferred', e, { to_batch_id: toBatchId, new_enrollment_id: nid, new_snapshot: await enrollmentSnapshot(db, nid) });
      return this.detail(db, nid);
    });
  }

  /** A fresh request for a student whose earlier enrollment ended (rejected, cancelled or withdrawn) — still needs approval. */
  async reEnroll(c: JwtClaims, id: string, d: Row = {}) {
    return this.run(c, async (db, t) => {
      const e = await this.row(db, id);
      if (!['rejected', 'cancelled', 'withdrawn'].includes(e.status)) throw new AppError('INVALID_STATUS_CHANGE', 422, `An enrollment that is ${e.status} cannot be re-enrolled`);
      return this.detail(db, await this.create(db, c, t, { student_id: e.student_id, batch_id: e.batch_id, kind: d.kind ?? e.kind, start_date: d.start_date, end_date: d.end_date, note: d.note }, id));
    });
  }

  // ================= waiting list =================
  /** Everyone waiting for a seat, first come first served. With `limit` it is paged (`page`, search `q`); `position` is always the place in the whole queue. */
  async waiting(c: JwtClaims, batchId: string, q: Row = {}) {
    return this.run(c, async (db) => {
      await own(db, 'batches', batchId, 'Batch');
      const args: unknown[] = [batchId]; let search = '';
      if (q.q && String(q.q).trim()) { args.push(like(String(q.q))); search = ` AND (lower(s.name) LIKE $2 ESCAPE '\\' OR lower(s.student_code) LIKE $2 ESCAPE '\\' OR s.phone LIKE $2 ESCAPE '\\')`; }
      // position is counted over the whole queue (a sub-select on the batch's waiting rows), so a page or a search still shows the true place
      const sql = (tail: string) => `SELECT w.id, w.student_id, w.note, w.created_at, s.name AS student_name, s.student_code, s.phone,
          (SELECT count(*)::int FROM waiting_list w2 WHERE w2.batch_id=w.batch_id AND w2.status='waiting' AND (w2.created_at, w2.id) <= (w.created_at, w.id)) AS position
        FROM waiting_list w JOIN students s ON s.id=w.student_id WHERE w.batch_id=$1 AND w.status='waiting'${search} ORDER BY w.created_at, w.id ${tail}`;
      if (q.limit === undefined) return (await db.query(sql('LIMIT 500'), args)).rows;
      const p = parsePage(q, 50);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM waiting_list w JOIN students s ON s.id=w.student_id WHERE w.batch_id=$1 AND w.status='waiting'${search} LIMIT 10001) c`, args)).rows[0].n;
      return paged((await db.query(sql(`LIMIT ${p.limit} OFFSET ${p.offset}`), args)).rows, total, p);
    });
  }
  async addWaiting(c: JwtClaims, batchId: string, d: Row) {
    await this.run(c, async (db, t) => {
      await own(db, 'batches', batchId, 'Batch');
      await own(db, 'students', d.student_id, 'Student', 'student_id');
      await assertFeature(db, t, 'waiting_list', c);
      if (!(await this.rules(db)).allow_waitlist) throw new AppError('WAITLIST_DISABLED', 422, 'This center does not use waiting lists');
      const b = await this.seats(db, batchId, false);
      if (!LIVE_BATCH.includes(b.status)) throw new AppError('BATCH_NOT_OPEN', 422, `The batch is ${b.status}`);
      if ((await db.query("SELECT 1 FROM enrollments WHERE student_id=$1 AND batch_id=$2 AND status IN ('requested','approved')", [d.student_id, batchId])).rowCount) throw new AppError('ENROLLMENT_EXISTS', 409, 'This student already has a request or seat in this batch');
      try { await db.query('INSERT INTO waiting_list(tenant_id,batch_id,student_id,note,added_by) VALUES ($1,$2,$3,$4,$5)', [t, batchId, d.student_id, d.note ?? null, c.sub]); }
      catch (e: any) { if (e.code === '23505') throw new AppError('ALREADY_WAITING', 409, 'This student is already on the waiting list'); throw e; }
    });
    return this.waiting(c, batchId);
  }
  async removeWaiting(c: JwtClaims, id: string) {
    await this.run(c, async (db) => {
      const r = UUID.test(id) ? await db.query("UPDATE waiting_list SET status='removed' WHERE id=$1 AND status='waiting' RETURNING 1", [id]) : { rowCount: 0 };
      if (!r.rowCount) throw notFound('Waiting list entry');
    });
  }
  /** Promote = a seat is free, so the waiting student gets an enrollment REQUEST (an approver still decides). */
  async promote(c: JwtClaims, id: string, d: Row = {}) {
    return this.run(c, async (db, t) => {
      const w = UUID.test(id) ? (await db.query("SELECT * FROM waiting_list WHERE id=$1 AND status='waiting' FOR UPDATE", [id])).rows[0] : null;
      if (!w) throw notFound('Waiting list entry');
      const eid = await this.create(db, c, t, { student_id: w.student_id, batch_id: w.batch_id, kind: 'regular', note: d.note ?? 'Promoted from the waiting list' });
      await db.query("UPDATE waiting_list SET status='promoted' WHERE id=$1", [id]);
      return this.detail(db, eid);
    });
  }
}
