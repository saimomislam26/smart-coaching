import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, hasPermission, notFound, withTenant } from '../lib';
import { withPlatform } from '../db-schema';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { PeopleService } from './people.service';
import { currentPlan, isOwner } from '../tenant/plan-guard';
import { enforced } from '../tenant/plans';
import { audit } from './audit';
import { parseCsv, toCsv } from './csv';
import { Row, UUID, bad, phoneOf } from './util';

export type Kind = 'student' | 'teacher';
export const MAX_IMPORT_ROWS = 10_000;
const MAX_STORED_ERRORS = 1000;
const CHUNK = 50;                               // rows per transaction
const STALE_SECONDS = 60;                       // a "running" job whose worker stopped beating is picked up again

const COLUMNS: Record<Kind, string[]> = {
  student: ['name', 'phone', 'email', 'gender', 'date_of_birth', 'class', 'branch', 'school_name', 'address', 'guardian_name', 'guardian_phone', 'guardian_relation'],
  teacher: ['name', 'phone', 'email', 'gender', 'qualification', 'employment_type', 'joining_date', 'subjects', 'branches'],
};
const ALIASES: Record<string, string> = {
  full_name: 'name', student_name: 'name', teacher_name: 'name', mobile: 'phone', mobile_number: 'phone', phone_number: 'phone', dob: 'date_of_birth', birth_date: 'date_of_birth',
  school: 'school_name', subject: 'subjects', branch_name: 'branch', class_name: 'class', parent_name: 'guardian_name', parent_phone: 'guardian_phone',
  guardian_mobile: 'guardian_phone', relation: 'guardian_relation', employment: 'employment_type', qualifications: 'qualification',
};
const headerKey = (h: string) => { const k = h.trim().toLowerCase().replace(/[\s\-.]+/g, '_'); return ALIASES[k] ?? k; };
const GENDERS = ['male', 'female', 'other'];
const RELATIONS = ['father', 'mother', 'guardian', 'sibling', 'other'];
const EMPLOYMENT = ['full_time', 'part_time', 'visiting'];

/** `2010-05-01` or `01/05/2010` (day first, as written in Bangladesh) → ISO date, or null when it is not a real date. */
export function isoDate(v: string): string | null {
  let y: number, m: number, d: number; let x: RegExpMatchArray | null;
  if ((x = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [d, m, y] = [+x[1], +x[2], +x[3]];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

interface Lookups { classes: Map<string, string>; branches: Map<string, string>; subjects: Map<string, string> }

/**
 * Bulk import of students and teachers from CSV (task 3.9). The upload only validates the header and size, stores the file with a job row and returns
 * at once; a background worker then creates the people row by row through the normal create paths (so every rule, ID format and event applies),
 * records a row-level error for each bad row, and keeps going. Progress is saved every few rows, so a restarted worker resumes where it stopped.
 */
@Injectable()
export class ImportService {
  private log = new Logger('import');
  private timer?: NodeJS.Timeout;
  private active = new Set<string>();
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PeopleService) private people: PeopleService) {}

  start(everyMs = Number(process.env.IMPORT_POLL_MS ?? 5000)) {
    if (this.timer || process.env.IMPORT_WORKER === 'off') return;
    this.timer = setInterval(() => { this.runOnce().catch((e) => this.log.error(`import worker failed: ${String(e)}`)); }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  // ---------- permissions ----------
  private need(c: JwtClaims, kind: Kind, action: 'create' | 'read') {
    const key = kind === 'student' ? `students.student.${action}` : `teachers.teacher.${action}`;
    if (!hasPermission(c.perms ?? [], key)) throw new AppError('FORBIDDEN', 403, 'You do not have permission to perform this action');
  }

  template(c: JwtClaims, kind: Kind) { tenantOf(c); return { filename: `${kind}s-import-template.csv`, content: toCsv(COLUMNS[kind], []) }; }

  // ---------- upload ----------
  async upload(c: JwtClaims, kind: Kind, content: unknown, fileName?: string) {
    this.need(c, kind, 'create');
    const t = tenantOf(c);
    if (typeof content !== 'string' || !content.trim()) throw bad('content', 'The file is empty');
    const rows = parseCsv(content);
    if (rows.length === 0) throw bad('content', 'The file is empty');
    const header = rows[0].map(headerKey);
    if (!header.includes('name')) throw new AppError('IMPORT_NO_NAME_COLUMN', 422, 'The first row must be a header with at least a "name" column', [{ field: 'content', message: 'Missing "name" column' }]);
    if (rows.length - 1 === 0) throw bad('content', 'The file has a header but no rows');
    if (rows.length - 1 > MAX_IMPORT_ROWS) throw new AppError('IMPORT_TOO_MANY_ROWS', 422, `At most ${MAX_IMPORT_ROWS} rows per import — split the file`, [{ field: 'content', message: 'Too many rows' }]);
    if (enforced()) {                                        // the plan's rows-per-file
      const plan = await withTenant(this.pool, t, (db) => currentPlan(db, t));
      const max = plan?.limits.max_import_rows ?? null;
      if (max !== null && rows.length - 1 > max) {
        const m = isOwner(c) ? `Your ${plan!.name} plan allows ${max} rows per import file — split the file or upgrade the plan.` : `This file is too long for this center (at most ${max} rows) — split it, or contact the center owner.`;
        throw new AppError('PLAN_LIMIT_REACHED', 403, m, [{ field: 'content', message: m }]);
      }
    }
    const ignored = [...new Set(header.filter((h, i) => h && !COLUMNS[kind].includes(h) && header.indexOf(h) === i))];
    const job = await withTenant(this.pool, t, async (db) => {
      const r = await db.query(`INSERT INTO import_jobs(tenant_id,kind,file_name,source,total_rows,created_by,by_owner) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [t, kind, fileName ? String(fileName).slice(0, 200) : null, content, rows.length - 1, c.sub, (c.roles ?? []).includes('owner')]);
      await audit(db, t, c.sub, `import.${kind}s.started`, { job_id: r.rows[0].id, rows: rows.length - 1 });
      return r.rows[0];
    });
    setImmediate(() => { this.runJob(t, job.id).catch((e) => this.log.error(`import job ${job.id} crashed: ${String(e)}`)); });
    return { ...this.view(job), ignored_columns: ignored };
  }

  // ---------- status ----------
  private view(j: Row, withErrors = false) {
    const v: Row = { id: j.id, kind: j.kind, status: j.status, file_name: j.file_name, total_rows: j.total_rows, processed_rows: j.processed_rows, created_count: j.created_count, error_count: j.error_count, failure: j.failure, created_at: j.created_at, finished_at: j.finished_at };
    if (withErrors) v.errors = (j.errors as Row[]).slice(0, 200).map((e) => ({ row: e.row, field: e.field ?? null, message: e.message }));
    return v;
  }
  private async job(db: PoolClient, c: JwtClaims, id: string) {
    const j = UUID.test(id) ? (await db.query('SELECT * FROM import_jobs WHERE id=$1', [id])).rows[0] : null;
    if (!j) throw notFound('Import job');
    this.need(c, j.kind, 'read');
    return j;
  }
  get(c: JwtClaims, id: string) { return withTenant(this.pool, tenantOf(c), async (db) => this.view(await this.job(db, c, id), true)); }
  async list(c: JwtClaims) {
    return withTenant(this.pool, tenantOf(c), async (db) => {
      const rows = (await db.query('SELECT * FROM import_jobs ORDER BY created_at DESC LIMIT 20')).rows.filter((j) => hasPermission(c.perms ?? [], j.kind === 'student' ? 'students.student.read' : 'teachers.teacher.read'));
      return { data: rows.map((j) => this.view(j)) };
    });
  }
  /** The original rows that failed, plus the reason — fix them and upload again. */
  errorsCsv(c: JwtClaims, id: string) {
    return withTenant(this.pool, tenantOf(c), async (db) => {
      const j = await this.job(db, c, id);
      const header = parseCsv(j.source)[0];
      const body = (j.errors as Row[]).map((e) => [...(e.data ?? []), ...Array(Math.max(0, header.length - (e.data?.length ?? 0))).fill(''), e.message]);
      return { filename: `${j.kind}s-import-errors.csv`, content: toCsv([...header, 'error'], body) };
    });
  }

  // ---------- worker ----------
  /** Finds open jobs of every center (queued, or running with a stopped worker) and runs them. */
  async runOnce(): Promise<number> {
    const open = (await withPlatform(this.pool, (db) => db.query(
      `SELECT id, tenant_id FROM import_jobs WHERE status='queued' OR (status='running' AND heartbeat_at < now() - make_interval(secs => $1)) ORDER BY created_at LIMIT 5`, [STALE_SECONDS]))).rows;
    for (const j of open) await this.runJob(j.tenant_id, j.id);
    return open.length;
  }

  private async lookups(t: string): Promise<Lookups> {
    return withTenant(this.pool, t, async (db) => {
      const map = async (sql: string, ...keys: string[]) => { const m = new Map<string, string>(); for (const r of (await db.query(sql)).rows) for (const k of keys) if (r[k]) m.set(String(r[k]).trim().toLowerCase(), r.id); return m; };
      return {
        classes: await map('SELECT id, name FROM classes WHERE deleted_at IS NULL', 'name'),
        branches: await map('SELECT id, name, code FROM branches WHERE deleted_at IS NULL', 'name', 'code'),
        subjects: await map('SELECT id, name FROM subjects WHERE deleted_at IS NULL', 'name'),
      };
    });
  }

  async runJob(t: string, id: string): Promise<void> {
    if (this.active.has(id)) return;
    this.active.add(id);
    try {
      // atomic claim: queued, or running but abandoned
      const job = await withTenant(this.pool, t, async (db) => (await db.query(
        `UPDATE import_jobs SET status='running', heartbeat_at=now() WHERE id=$1 AND (status='queued' OR (status='running' AND heartbeat_at < now() - make_interval(secs => $2))) RETURNING *`, [id, STALE_SECONDS])).rows[0]);
      if (!job) return;
      const claims = { sub: job.created_by, tenant_id: t, user_type: 'staff', perms: [], branch_ids: [], roles: job.by_owner ? ['owner'] : [] } as unknown as JwtClaims;
      try {
        const rows = parseCsv(job.source); const header = rows[0].map(headerKey); const data = rows.slice(1);
        const lk = await this.lookups(t);
        let created = job.created_count as number; let failed = job.error_count as number; const errors: Row[] = job.errors; let n = job.processed_rows as number;
        // One transaction per chunk of rows (fast), one savepoint per row (a bad row undoes only itself). Progress is saved with each chunk.
        while (n < data.length) {
          const end = Math.min(n + CHUNK, data.length);
          await withTenant(this.pool, t, async (db) => {
            let ok = 0; let bad_ = 0; const newErrors: Row[] = [];
            for (let i = n; i < end; i++) {
              const rec: Record<string, string> = {}; header.forEach((h, k) => { if (h && rec[h] === undefined) rec[h] = (data[i][k] ?? '').trim(); });
              await db.query('SAVEPOINT row');
              try {
                if (job.kind === 'student') await this.student(db, claims, t, rec, lk); else await this.teacher(db, claims, t, rec, lk);
                await db.query('RELEASE SAVEPOINT row'); ok++;
              } catch (e: any) {
                await db.query('ROLLBACK TO SAVEPOINT row'); await db.query('RELEASE SAVEPOINT row'); bad_++;
                if (errors.length + newErrors.length < MAX_STORED_ERRORS) newErrors.push({ row: i + 2, field: e?.errors?.[0]?.field ?? null, message: e instanceof AppError ? (e.errors?.[0]?.message ?? e.message) : 'Unexpected error', data: data[i] });
                if (!(e instanceof AppError)) this.log.error(`import ${id} row ${i + 2}: ${String(e)}`);
              }
            }
            created += ok; failed += bad_; errors.push(...newErrors); n = end;
            const finished = n >= data.length;
            await db.query(`UPDATE import_jobs SET processed_rows=$2, created_count=$3, error_count=$4, errors=$5, heartbeat_at=now(),
                status=CASE WHEN $6 THEN 'done' ELSE status END, finished_at=CASE WHEN $6 THEN now() ELSE finished_at END WHERE id=$1`, [id, n, created, failed, JSON.stringify(errors), finished]);
            if (finished) await audit(db, t, job.created_by, `import.${job.kind}s.finished`, { job_id: id, created, failed });
          });
        }
      } catch (e) {
        this.log.error(`import ${id} failed: ${String(e)}`);
        await withTenant(this.pool, t, (db) => db.query(`UPDATE import_jobs SET status='failed', failure=$2, finished_at=now() WHERE id=$1`, [id, 'The import stopped unexpectedly — upload the file again'])).catch(() => undefined);
      }
    } finally { this.active.delete(id); }
  }

  // ---------- one row ----------
  private pick(map: Map<string, string>, v: string, field: string, label: string) {
    if (!v) return undefined;
    const id = map.get(v.trim().toLowerCase());
    if (!id) throw bad(field, `${label} "${v}" does not exist in this center`);
    return id;
  }
  private many(map: Map<string, string>, v: string, field: string, label: string) {
    return [...new Set((v ? v.split(/[;|]/) : []).map((x) => x.trim()).filter(Boolean).map((x) => this.pick(map, x, field, label)!))];
  }
  private gender(v: string) {
    if (!v) return undefined; const g = v.toLowerCase();
    if (!GENDERS.includes(g)) throw bad('gender', 'Gender must be male, female or other');
    return g;
  }
  private date(v: string, field: string) {
    if (!v) return undefined; const d = isoDate(v);
    if (!d) throw bad(field, 'Use a real date like 2010-05-01 or 01/05/2010');
    return d;
  }

  private async student(db: PoolClient, c: JwtClaims, t: string, r: Record<string, string>, lk: Lookups) {
    if (!r.name || r.name.length < 2) throw bad('name', 'Name is required (at least 2 letters)');
    const body: Row = {
      name: r.name, phone: r.phone || undefined, email: r.email || undefined, gender: this.gender(r.gender), date_of_birth: this.date(r.date_of_birth, 'date_of_birth'),
      class_id: this.pick(lk.classes, r.class, 'class', 'Class'), branch_id: this.pick(lk.branches, r.branch, 'branch', 'Branch'), school_name: r.school_name || undefined, address: r.address || undefined,
    };
    if (r.guardian_relation && !RELATIONS.includes(r.guardian_relation.toLowerCase())) throw bad('guardian_relation', 'Relation must be father, mother, guardian, sibling or other');
    if (r.guardian_name || r.guardian_phone) {
      if (!r.guardian_name && !r.guardian_phone) throw bad('guardian_name', 'Guardian name is required');
      const relation = (r.guardian_relation || 'guardian').toLowerCase();
      // brothers and sisters share one guardian record: an existing guardian with the same phone is linked, not duplicated
      const existing = r.guardian_phone ? await this.guardianByPhone(db, r.guardian_phone) : null;
      body.guardian = existing ? { guardian_id: existing, relation } : { name: r.guardian_name, phone: r.guardian_phone || undefined, relation };
      if (!existing && !r.guardian_name) throw bad('guardian_name', 'Guardian name is required');
    }
    if (await this.studentExists(db, r.name, r.phone)) throw bad('name', 'A student with this name and phone already exists');
    await this.people.insertStudent(db, c, t, body);
  }
  private async teacher(db: PoolClient, c: JwtClaims, t: string, r: Record<string, string>, lk: Lookups) {
    if (!r.name || r.name.length < 2) throw bad('name', 'Name is required (at least 2 letters)');
    if (r.employment_type && !EMPLOYMENT.includes(r.employment_type.toLowerCase())) throw bad('employment_type', 'Employment type must be full_time, part_time or visiting');
    await this.people.insertTeacher(db, c, t, {
      name: r.name, phone: r.phone || undefined, email: r.email || undefined, gender: this.gender(r.gender), qualification: r.qualification || undefined,
      employment_type: r.employment_type ? r.employment_type.toLowerCase() : undefined, joining_date: this.date(r.joining_date, 'joining_date'),
      subject_ids: this.many(lk.subjects, r.subjects, 'subjects', 'Subject'), branch_ids: this.many(lk.branches, r.branches, 'branches', 'Branch'),
    });
  }

  private async guardianByPhone(db: PoolClient, raw: string): Promise<string | null> {
    const phone = phoneOf(raw, 'guardian_phone');
    return (await db.query('SELECT id FROM guardians WHERE phone=$1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1', [phone])).rows[0]?.id ?? null;
  }
  private async studentExists(db: PoolClient, name: string, rawPhone: string): Promise<boolean> {
    if (!rawPhone) return false;
    const phone = phoneOf(rawPhone);
    return !!(await db.query('SELECT 1 FROM students WHERE lower(name)=lower($1) AND phone=$2 AND deleted_at IS NULL LIMIT 1', [name, phone])).rowCount;
  }
}
