import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, notFound, paged, parsePage, withTenant } from '../lib';
import { currentPlan, isOwner } from '../tenant/plan-guard';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { importTemplate } from './import-template';
import { TEMPLATES } from './templates';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = Record<string, any>;

/** Simple "named thing" resources share one implementation. `refs` = columns pointing at other tables (checked to belong to the same center). */
interface Spec {
  table: string; label: string; code: string;               // code = error code prefix, e.g. LEVEL → LEVEL_EXISTS / LEVEL_IN_USE
  cols: string[]; refs?: Record<string, { table: string; label: string }>;
  order: string; softActive?: boolean;
  inUse?: string[];                                         // each query returns a row when something still uses the item
  search?: string[];
}
const SPECS = {
  level: { table: 'education_levels', label: 'Education level', code: 'LEVEL', cols: ['name', 'sort_order'], order: 'sort_order, name',  search: ['name'],
    inUse: ['SELECT 1 FROM classes WHERE level_id=$1 AND deleted_at IS NULL LIMIT 1'] },
  group: { table: 'groups', label: 'Group', code: 'GROUP', cols: ['name'], order: 'name',  search: ['name'],
    inUse: ['SELECT 1 FROM batches WHERE group_id=$1 AND deleted_at IS NULL LIMIT 1', 'SELECT 1 FROM class_subjects WHERE group_id=$1 LIMIT 1'] },
  subject: { table: 'subjects', label: 'Subject', code: 'SUBJECT', cols: ['name', 'code', 'is_active'], order: 'name', search: ['name', 'code'],
    inUse: ['SELECT 1 FROM class_subjects WHERE subject_id=$1 LIMIT 1', 'SELECT 1 FROM batch_subjects bs JOIN batches b ON b.id=bs.batch_id WHERE bs.subject_id=$1 AND b.deleted_at IS NULL LIMIT 1', 'SELECT 1 FROM courses WHERE subject_id=$1 AND deleted_at IS NULL LIMIT 1'] },
  course: { table: 'courses', label: 'Course', code: 'COURSE', cols: ['name', 'description', 'subject_id', 'class_id'], order: 'name', search: ['name'],
    refs: { subject_id: { table: 'subjects', label: 'Subject' }, class_id: { table: 'classes', label: 'Class' } } },
} satisfies Record<string, Spec>;
export type SpecKey = keyof typeof SPECS;

const BATCH_COLS = ['name', 'code', 'branch_id', 'class_id', 'group_id', 'session_id', 'mode', 'class_format', 'capacity', 'start_date', 'end_date', 'online_link'];
/** Where a batch may go from each status. */
export const BATCH_FLOW: Record<string, string[]> = {
  draft: ['open', 'cancelled'], open: ['running', 'draft', 'cancelled'], running: ['completed', 'cancelled'], completed: [], cancelled: ['draft'],
};
const uniqueMsg = (e: any, code: string, what: string) => { if (e?.code === '23505') throw new AppError(code, 409, what); throw e; };

@Injectable()
export class AcademicService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, tenantId: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, (db) => fn(db, t));
  }

  /** The id must exist among THIS center's live rows (foreign keys alone do not stop a pointer to another center's row). */
  private async own(db: PoolClient, table: string, id: unknown, label: string, field?: string, live = true) {
    if (typeof id !== 'string' || !UUID.test(id) || !(await db.query(`SELECT 1 FROM ${table} WHERE id=$1 ${live ? 'AND deleted_at IS NULL' : ''}`, [id])).rowCount) {
      throw field ? new AppError('VALIDATION_ERROR', 422, `${label} not found`, [{ field, message: `${label} not found` }]) : notFound(label);
    }
  }

  // ---------------- simple resources: levels, groups, subjects, courses ----------------
  async list(c: JwtClaims, key: SpecKey, q: { q?: string; page?: string; limit?: string; class_id?: string; subject_id?: string } = {}) {
    const s: Spec = SPECS[key];
    return this.run(c, async (db) => {
      const where = ['deleted_at IS NULL']; const args: unknown[] = [];
      if (q.q && s.search) { args.push(`%${q.q.trim().toLowerCase()}%`); where.push(`(${s.search.map((f) => `lower(coalesce(${f},'')) LIKE $${args.length}`).join(' OR ')})`); }
      for (const f of ['class_id', 'subject_id'] as const) if (q[f] && s.refs?.[f]) { if (!UUID.test(q[f]!)) return { data: [], meta: { page: 1, limit: 0, total: 0 } }; args.push(q[f]); where.push(`${f}=$${args.length}`); }
      const p = parsePage(q, 200);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM ${s.table} WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT * FROM ${s.table} WHERE ${where.join(' AND ')} ORDER BY ${s.order} LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  async create(c: JwtClaims, key: SpecKey, d: Row) {
    const s: Spec = SPECS[key];
    return this.run(c, async (db, t) => {
      const cols = s.cols.filter((k) => d[k] !== undefined);
      for (const [f, r] of Object.entries(s.refs ?? {})) if (d[f] !== undefined && d[f] !== null) await this.own(db, r.table, d[f], r.label, f);
      try {
        return (await db.query(`INSERT INTO ${s.table}(tenant_id${cols.map((k) => ',' + k).join('')}) VALUES ($1${cols.map((_, i) => `,$${i + 2}`).join('')}) RETURNING *`,
          [t, ...cols.map((k) => (typeof d[k] === 'string' ? d[k].trim() : d[k]))])).rows[0];
      } catch (e) { return uniqueMsg(e, `${s.code}_EXISTS`, `${s.label} "${String(d.name).trim()}" already exists`); }
    });
  }

  async get(c: JwtClaims, key: SpecKey, id: string) {
    const s: Spec = SPECS[key];
    return this.run(c, async (db) => this.getRow(db, s, id));
  }
  private async getRow(db: PoolClient, s: Spec, id: string) {
    const r = UUID.test(id) ? (await db.query(`SELECT * FROM ${s.table} WHERE id=$1 AND deleted_at IS NULL`, [id])).rows[0] : null;
    if (!r) throw notFound(s.label);
    return r;
  }

  async update(c: JwtClaims, key: SpecKey, id: string, d: Row) {
    const s: Spec = SPECS[key];
    return this.run(c, async (db) => {
      await this.getRow(db, s, id);
      const cols = s.cols.filter((k) => d[k] !== undefined);
      for (const [f, r] of Object.entries(s.refs ?? {})) if (d[f] !== undefined && d[f] !== null) await this.own(db, r.table, d[f], r.label, f);
      if (cols.length) {
        try {
          await db.query(`UPDATE ${s.table} SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => (typeof d[k] === 'string' ? d[k].trim() : d[k]))]);
        } catch (e) { uniqueMsg(e, `${s.code}_EXISTS`, `${s.label} "${String(d.name).trim()}" already exists`); }
      }
      return this.getRow(db, s, id);
    });
  }

  async remove(c: JwtClaims, key: SpecKey, id: string) {
    const s: Spec = SPECS[key];
    await this.run(c, async (db) => {
      await this.getRow(db, s, id);
      for (const q of s.inUse ?? []) if ((await db.query(q, [id])).rowCount) throw new AppError(`${s.code}_IN_USE`, 409, `${s.label} is still in use — remove it from classes/batches first`);
      await db.query(`UPDATE ${s.table} SET deleted_at=now() WHERE id=$1`, [id]);
    });
  }

  // ---------------- classes ----------------
  async listClasses(c: JwtClaims, q: { level_id?: string; q?: string; active?: string; page?: string; limit?: string } = {}) {
    return this.run(c, async (db) => {
      const where = ['c.deleted_at IS NULL']; const args: unknown[] = [];
      if (q.level_id) { if (!UUID.test(q.level_id)) return paged([], 0, parsePage(q)); args.push(q.level_id); where.push(`c.level_id=$${args.length}`); }
      if (q.q) { args.push(`%${q.q.trim().toLowerCase()}%`); where.push(`(lower(c.name) LIKE $${args.length} OR lower(coalesce(c.code,'')) LIKE $${args.length})`); }
      if (q.active === 'true') where.push('c.is_active');
      const p = parsePage(q, 200);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM classes c WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT c.*, l.name AS level_name, (SELECT count(*)::int FROM class_subjects cs WHERE cs.class_id=c.id) AS subject_count
           FROM classes c LEFT JOIN education_levels l ON l.id=c.level_id WHERE ${where.join(' AND ')} ORDER BY c.sort_order, c.name LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  private async classRow(db: PoolClient, id: string) {
    const r = UUID.test(id) ? (await db.query(
      `SELECT c.*, l.name AS level_name FROM classes c LEFT JOIN education_levels l ON l.id=c.level_id WHERE c.id=$1 AND c.deleted_at IS NULL`, [id])).rows[0] : null;
    if (!r) throw notFound('Class');
    r.subjects = (await db.query(
      `SELECT cs.subject_id, s.name AS subject_name, cs.group_id, g.name AS group_name
         FROM class_subjects cs JOIN subjects s ON s.id=cs.subject_id LEFT JOIN groups g ON g.id=cs.group_id WHERE cs.class_id=$1 ORDER BY s.name`, [id])).rows;
    return r;
  }
  getClass(c: JwtClaims, id: string) { return this.run(c, (db) => this.classRow(db, id)); }

  async createClass(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      if (d.level_id) await this.own(db, 'education_levels', d.level_id, 'Education level', 'level_id');
      try {
        const id = (await db.query(`INSERT INTO classes(tenant_id,level_id,name,code,sort_order,medium,curriculum,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,true)) RETURNING id`,
          [t, d.level_id ?? null, d.name.trim(), d.code ?? null, d.sort_order ?? 0, d.medium ?? null, d.curriculum ?? null, d.is_active ?? null])).rows[0].id;
        return this.classRow(db, id);
      } catch (e) { return uniqueMsg(e, 'CLASS_EXISTS', `Class "${d.name.trim()}" already exists`); }
    });
  }

  async updateClass(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db) => {
      await this.classRow(db, id);
      if (d.level_id) await this.own(db, 'education_levels', d.level_id, 'Education level', 'level_id');
      const cols = ['name', 'code', 'level_id', 'sort_order', 'medium', 'curriculum', 'is_active'].filter((k) => d[k] !== undefined);
      if (cols.length) {
        try { await db.query(`UPDATE classes SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => (typeof d[k] === 'string' ? d[k].trim() : d[k]))]); }
        catch (e) { uniqueMsg(e, 'CLASS_EXISTS', `Class "${String(d.name).trim()}" already exists`); }
      }
      return this.classRow(db, id);
    });
  }

  async deleteClass(c: JwtClaims, id: string) {
    await this.run(c, async (db) => {
      await this.classRow(db, id);
      if ((await db.query('SELECT 1 FROM batches WHERE class_id=$1 AND deleted_at IS NULL LIMIT 1', [id])).rowCount) throw new AppError('CLASS_IN_USE', 409, 'Class still has batches — remove or move them first');
      await db.query('DELETE FROM class_subjects WHERE class_id=$1', [id]);
      await db.query('UPDATE courses SET deleted_at=now() WHERE class_id=$1 AND deleted_at IS NULL', [id]);
      await db.query('UPDATE classes SET deleted_at=now() WHERE id=$1', [id]);
    });
  }

  /** Replaces the subjects taught in a class. */
  async setClassSubjects(c: JwtClaims, id: string, items: { subject_id: string; group_id?: string }[]) {
    return this.run(c, async (db, t) => {
      await this.classRow(db, id);
      const seen = new Set<string>();
      for (const [i, it] of items.entries()) {
        if (seen.has(it.subject_id)) throw new AppError('VALIDATION_ERROR', 422, 'A subject is listed twice', [{ field: `subjects.${i}.subject_id`, message: 'Listed twice' }]);
        seen.add(it.subject_id);
        await this.own(db, 'subjects', it.subject_id, 'Subject', `subjects.${i}.subject_id`);
        if (it.group_id) await this.own(db, 'groups', it.group_id, 'Group', `subjects.${i}.group_id`);
      }
      await db.query('DELETE FROM class_subjects WHERE class_id=$1', [id]);
      for (const it of items) await db.query('INSERT INTO class_subjects(tenant_id,class_id,subject_id,group_id) VALUES ($1,$2,$3,$4)', [t, id, it.subject_id, it.group_id ?? null]);
      return this.classRow(db, id);
    });
  }

  // ---------------- classrooms ----------------
  async listClassrooms(c: JwtClaims, branchId: string) {
    return this.run(c, async (db) => {
      await this.own(db, 'branches', branchId, 'Branch');
      return { data: (await db.query('SELECT * FROM classrooms WHERE branch_id=$1 AND deleted_at IS NULL ORDER BY name', [branchId])).rows };
    });
  }
  async createClassroom(c: JwtClaims, branchId: string, d: Row) {
    return this.run(c, async (db, t) => {
      await this.own(db, 'branches', branchId, 'Branch');
      try {
        return (await db.query('INSERT INTO classrooms(tenant_id,branch_id,name,capacity,is_online) VALUES ($1,$2,$3,$4,COALESCE($5,false)) RETURNING *', [t, branchId, d.name.trim(), d.capacity ?? null, d.is_online ?? null])).rows[0];
      } catch (e) { return uniqueMsg(e, 'CLASSROOM_EXISTS', `Room "${d.name.trim()}" already exists in this branch`); }
    });
  }
  async updateClassroom(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db) => {
      await this.own(db, 'classrooms', id, 'Classroom');
      const cols = ['name', 'capacity', 'is_online', 'is_active'].filter((k) => d[k] !== undefined);
      if (cols.length) {
        try { await db.query(`UPDATE classrooms SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => (typeof d[k] === 'string' ? d[k].trim() : d[k]))]); }
        catch (e) { uniqueMsg(e, 'CLASSROOM_EXISTS', 'A room with this name already exists in this branch'); }
      }
      return (await db.query('SELECT * FROM classrooms WHERE id=$1', [id])).rows[0];
    });
  }
  async deleteClassroom(c: JwtClaims, id: string) {
    await this.run(c, async (db) => { await this.own(db, 'classrooms', id, 'Classroom'); await db.query('UPDATE classrooms SET deleted_at=now(), is_active=false WHERE id=$1', [id]); });
  }

  // ---------------- batches ----------------
  private async batchRow(db: PoolClient, id: string) {
    const r = UUID.test(id) ? (await db.query(
      `SELECT b.*, to_char(b.start_date,'YYYY-MM-DD') AS start_date, to_char(b.end_date,'YYYY-MM-DD') AS end_date, c.name AS class_name, g.name AS group_name, s.name AS session_name, br.name AS branch_name
         FROM batches b LEFT JOIN classes c ON c.id=b.class_id LEFT JOIN groups g ON g.id=b.group_id
         LEFT JOIN academic_sessions s ON s.id=b.session_id LEFT JOIN branches br ON br.id=b.branch_id
        WHERE b.id=$1 AND b.deleted_at IS NULL`, [id])).rows[0] : null;
    if (!r) throw notFound('Batch');
    r.subjects = (await db.query('SELECT bs.subject_id, s.name AS subject_name FROM batch_subjects bs JOIN subjects s ON s.id=bs.subject_id WHERE bs.batch_id=$1 ORDER BY s.name', [id])).rows;
    r.enrolled = (await db.query("SELECT count(*)::int n FROM enrollments WHERE batch_id=$1 AND status='approved'", [id])).rows[0].n;
    r.available = r.capacity === null ? null : r.capacity - r.enrolled;
    return r;
  }
  getBatch(c: JwtClaims, id: string) { return this.run(c, (db) => this.batchRow(db, id)); }

  async capacity(c: JwtClaims, id: string) {
    const b = await this.getBatch(c, id);
    return { batch_id: b.id, capacity: b.capacity, enrolled: b.enrolled, available: b.available, is_full: b.capacity !== null && b.enrolled >= b.capacity };
  }

  async listBatches(c: JwtClaims, q: { branch_id?: string; class_id?: string; session_id?: string; subject_id?: string; status?: string; mode?: string; q?: string; page?: string; limit?: string } = {}) {
    return this.run(c, async (db) => {
      const where = ['b.deleted_at IS NULL']; const args: unknown[] = [];
      for (const f of ['branch_id', 'class_id', 'session_id'] as const) if (q[f]) { if (!UUID.test(q[f]!)) return paged([], 0, parsePage(q)); args.push(q[f]); where.push(`b.${f}=$${args.length}`); }
      if (q.subject_id) { if (!UUID.test(q.subject_id)) return paged([], 0, parsePage(q)); args.push(q.subject_id); where.push(`EXISTS (SELECT 1 FROM batch_subjects bs WHERE bs.batch_id=b.id AND bs.subject_id=$${args.length})`); }
      if (q.status) { args.push(q.status.split(',')); where.push(`b.status = ANY($${args.length})`); }
      if (q.mode) { args.push(q.mode); where.push(`b.mode=$${args.length}`); }
      if (q.q) { args.push(`%${q.q.trim().toLowerCase()}%`); where.push(`(lower(b.name) LIKE $${args.length} OR lower(b.code) LIKE $${args.length})`); }
      const p = parsePage(q, 100);
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM batches b WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT b.*, to_char(b.start_date,'YYYY-MM-DD') AS start_date, to_char(b.end_date,'YYYY-MM-DD') AS end_date, c.name AS class_name, br.name AS branch_name, s.name AS session_name,
                (SELECT count(*)::int FROM batch_subjects bs WHERE bs.batch_id=b.id) AS subject_count, (SELECT count(*)::int FROM enrollments e WHERE e.batch_id=b.id AND e.status='approved') AS enrolled
           FROM batches b LEFT JOIN classes c ON c.id=b.class_id LEFT JOIN branches br ON br.id=b.branch_id LEFT JOIN academic_sessions s ON s.id=b.session_id
          WHERE ${where.join(' AND ')} ORDER BY b.created_at DESC, b.name LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  private async checkBatchFields(db: PoolClient, d: Row, cur?: Row) {
    if (d.branch_id) await this.own(db, 'branches', d.branch_id, 'Branch', 'branch_id');
    if (d.class_id) await this.own(db, 'classes', d.class_id, 'Class', 'class_id');
    if (d.group_id) await this.own(db, 'groups', d.group_id, 'Group', 'group_id');
    if (d.session_id) await this.own(db, 'academic_sessions', d.session_id, 'Academic session', 'session_id', false);
    const m = { ...cur, ...d };
    const bad = (field: string, message: string) => { throw new AppError('VALIDATION_ERROR', 422, message, [{ field, message }]); };
    if (m.start_date && m.end_date && String(m.end_date).slice(0, 10) < String(m.start_date).slice(0, 10)) bad('end_date', 'End date cannot be before the start date');
    if (m.class_format === 'one_to_one' && m.capacity !== null && m.capacity !== undefined && m.capacity !== 1) bad('capacity', 'A one-to-one batch has exactly one seat');
    if (m.mode === 'offline' && m.online_link) bad('online_link', 'An offline batch has no online link');
  }

  async createBatch(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      await this.checkBatchFields(db, d);
      const oneToOne = d.class_format === 'one_to_one';
      try {
        const id = (await db.query(
          `INSERT INTO batches(tenant_id,name,code,branch_id,class_id,group_id,session_id,mode,class_format,capacity,start_date,end_date,online_link)
           VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'offline'),COALESCE($9,'group'),$10,$11,$12,$13) RETURNING id`,
          [t, d.name.trim(), d.code.trim().toUpperCase(), d.branch_id ?? null, d.class_id ?? null, d.group_id ?? null, d.session_id ?? null, d.mode ?? null, d.class_format ?? null,
            oneToOne ? 1 : d.capacity ?? null, d.start_date ?? null, d.end_date ?? null, d.online_link ?? null])).rows[0].id;
        if (d.subject_ids?.length) await this.writeSubjects(db, t, id, d.subject_ids);
        return this.batchRow(db, id);
      } catch (e) { return uniqueMsg(e, 'BATCH_CODE_EXISTS', `A batch with code "${d.code.trim().toUpperCase()}" already exists`); }
    });
  }

  async updateBatch(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db) => {
      const cur = await this.batchRow(db, id);
      if (cur.status === 'completed' || cur.status === 'cancelled') throw new AppError('BATCH_CLOSED', 422, `A ${cur.status} batch cannot be edited`);
      const next = { ...d };
      if (next.class_format === 'one_to_one') next.capacity = 1;
      await this.checkBatchFields(db, next, cur);
      if (next.mode === 'offline') next.online_link = null;
      const cols = [...BATCH_COLS].filter((k) => next[k] !== undefined);
      if (cols.length) {
        try { await db.query(`UPDATE batches SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [id, ...cols.map((k) => (k === 'code' ? String(next[k]).trim().toUpperCase() : typeof next[k] === 'string' ? next[k].trim() : next[k]))]); }
        catch (e) { uniqueMsg(e, 'BATCH_CODE_EXISTS', 'A batch with this code already exists'); }
      }
      return this.batchRow(db, id);
    });
  }

  async deleteBatch(c: JwtClaims, id: string) {
    await this.run(c, async (db) => {
      const b = await this.batchRow(db, id);
      if (b.status === 'open' || b.status === 'running') throw new AppError('BATCH_ACTIVE', 422, 'An open or running batch cannot be deleted — cancel it first');
      if ((await db.query("SELECT 1 FROM enrollments WHERE batch_id=$1 AND status IN ('requested','approved') LIMIT 1", [id])).rowCount) throw new AppError('BATCH_IN_USE', 409, 'This batch still has students or pending requests — withdraw or move them first');
      await db.query('UPDATE batches SET deleted_at=now() WHERE id=$1', [id]);
      await this.releaseSchedule(db, id, 'Batch deleted');
    });
  }

  /** A batch that is cancelled, completed or deleted stops using its teachers and rooms: weekly classes stop and upcoming unstarted classes are cancelled (past ones stay as history). */
  private async releaseSchedule(db: PoolClient, batchId: string, reason: string) {
    await db.query('UPDATE batch_schedule_rules SET is_active=false, updated_at=now() WHERE batch_id=$1 AND is_active', [batchId]);
    await db.query("UPDATE class_sessions SET status='cancelled', cancel_reason=$2, updated_at=now() WHERE batch_id=$1 AND status='scheduled' AND starts_at > now()", [batchId, reason]);
  }

  private async writeSubjects(db: PoolClient, t: string, batchId: string, ids: string[]) {
    const uniq = [...new Set(ids)];
    for (const [i, s] of uniq.entries()) await this.own(db, 'subjects', s, 'Subject', `subject_ids.${i}`);
    await db.query('DELETE FROM batch_subjects WHERE batch_id=$1', [batchId]);
    for (const s of uniq) await db.query('INSERT INTO batch_subjects(tenant_id,batch_id,subject_id) VALUES ($1,$2,$3)', [t, batchId, s]);
  }

  async setBatchSubjects(c: JwtClaims, id: string, subjectIds: string[]) {
    return this.run(c, async (db, t) => {
      const b = await this.batchRow(db, id);
      if (b.status === 'completed' || b.status === 'cancelled') throw new AppError('BATCH_CLOSED', 422, `A ${b.status} batch cannot be edited`);
      await this.writeSubjects(db, t, id, subjectIds);
      if (!subjectIds.length && (b.status === 'open' || b.status === 'running')) throw new AppError('BATCH_NEEDS_SUBJECT', 422, 'An open or running batch needs at least one subject');
      return this.batchRow(db, id);
    });
  }

  /** draft → open → running → completed (or cancelled). Opening needs a subject and respects the plan's active-batch limit. */
  async setBatchStatus(c: JwtClaims, id: string, to: string) {
    return this.run(c, async (db, t) => {
      const b = await this.batchRow(db, id);
      if (!BATCH_FLOW[b.status]?.includes(to)) throw new AppError('INVALID_TRANSITION', 422, `A ${b.status} batch cannot become ${to}`);
      const becomesActive = (to === 'open' || to === 'running') && b.status !== 'open' && b.status !== 'running';
      if (to === 'open' || to === 'running') {
        if (!b.subjects.length) throw new AppError('BATCH_NEEDS_SUBJECT', 422, 'Add at least one subject before opening the batch');
      }
      if (becomesActive) await this.assertPlanRoom(db, t, c);
      await db.query('UPDATE batches SET status=$2, updated_at=now() WHERE id=$1', [id, to]);
      if (to === 'cancelled' || to === 'completed') await this.releaseSchedule(db, id, `Batch ${to}`);
      return this.batchRow(db, id);
    });
  }

  private async assertPlanRoom(db: PoolClient, t: string, c?: JwtClaims) {
    const plan = await currentPlan(db, t);
    const max = plan?.limits.max_active_batches ?? null;
    if (max === null) return;
    const n = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM batches WHERE deleted_at IS NULL AND status IN ('open','running') LIMIT 10001) c`)).rows[0].n;
    if (n < max) return;
    const m = isOwner(c) ? `Your ${plan!.name} plan allows ${max} open batches. Close one or upgrade the plan.` : 'This center has reached a limit. Please contact the center owner.';
    throw new AppError('PLAN_LIMIT_REACHED', 403, m, [{ field: 'batches', message: isOwner(c) ? m : 'Please contact the center owner.' }]);
  }

  /** Copies a batch's setup (and its subjects/teachers) into a new DRAFT batch with a new code. Everything can be overridden. */
  async duplicateBatch(c: JwtClaims, id: string, o: { name?: string; code?: string; start_date?: string; end_date?: string; session_id?: string }) {
    return this.run(c, async (db, t) => {
      const src = await this.batchRow(db, id);
      if (o.session_id) await this.own(db, 'academic_sessions', o.session_id, 'Academic session', 'session_id', false);
      const start = o.start_date ?? null; const end = o.end_date ?? null;
      if (start && end && end < start) throw new AppError('VALIDATION_ERROR', 422, 'End date cannot be before the start date', [{ field: 'end_date', message: 'End date cannot be before the start date' }]);
      let code = o.code?.trim().toUpperCase();
      if (!code) {                                         // first free "<CODE>-2", "-3", …
        const base = String(src.code).replace(/-\d+$/, '');
        for (let n = 2; ; n++) { code = `${base}-${n}`; if (!(await db.query('SELECT 1 FROM batches WHERE tenant_id=$1 AND lower(code)=lower($2) AND deleted_at IS NULL', [t, code])).rowCount) break; }
      }
      try {
        const nid = (await db.query(
          `INSERT INTO batches(tenant_id,name,code,branch_id,class_id,group_id,session_id,mode,class_format,capacity,start_date,end_date,online_link,status,cloned_from_id)
           SELECT tenant_id,$2,$3,branch_id,class_id,group_id,COALESCE($4,session_id),mode,class_format,capacity,
                  CASE WHEN $5::date IS NOT NULL OR $6::date IS NOT NULL THEN $5::date ELSE start_date END, CASE WHEN $5::date IS NOT NULL OR $6::date IS NOT NULL THEN $6::date ELSE end_date END,
                  online_link,'draft',id FROM batches WHERE id=$1 RETURNING id`,
          [id, o.name?.trim() || `${src.name} (copy)`, code, o.session_id ?? null, start, end])).rows[0].id;
        await db.query('INSERT INTO batch_subjects(tenant_id,batch_id,subject_id) SELECT tenant_id,$2,subject_id FROM batch_subjects WHERE batch_id=$1', [id, nid]);
        await db.query('INSERT INTO batch_teachers(tenant_id,batch_id,teacher_id,subject_id,role) SELECT tenant_id,$2,teacher_id,subject_id,role FROM batch_teachers WHERE batch_id=$1', [id, nid]);
        return this.batchRow(db, nid);
      } catch (e) { return uniqueMsg(e, 'BATCH_CODE_EXISTS', `A batch with code "${code}" already exists`); }
    });
  }

  // ---------------- starter templates ----------------
  templates(c: JwtClaims) { tenantOf(c); return { data: TEMPLATES.map((t) => ({ code: t.code, name: t.name, description: t.description, levels: t.levels.length, classes: t.classes.length, groups: t.groups.length, subjects: t.subjects.length })) }; }

  applyTemplate(c: JwtClaims, code: string) { return this.run(c, (db, t) => this.importTemplate(db, t, code)); }

  importTemplate(db: PoolClient, t: string, code: string) { return importTemplate(db, t, code); }
}
