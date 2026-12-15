import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, enqueueEvent, notFound, withTenant } from '../lib';
import { DB } from '../db-schema';
import { OWNER_ONLY_SETTINGS, defaultSettings, isSettingKey, validateSetting } from './settings-schemas';
import { isOwner } from './plan-guard';
import { PG_POOL, tenantOf } from './tenant.service';
import { audit } from '../people/audit';

const uuidLike = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);

@Injectable()
export class ConfigService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, tenantId: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, (db) => fn(db, t));
  }

  // ---------------- settings ----------------
  async allSettings(c: JwtClaims) {
    return this.run(c, async (db) => {
      const rows = (await db.query('SELECT key,value,version,updated_at FROM tenant_settings')).rows;
      return { data: rows.filter((r) => isOwner(c) || !OWNER_ONLY_SETTINGS.includes(r.key)).sort((a, b) => a.key.localeCompare(b.key)) };
    });
  }

  private ownerOnly(c: JwtClaims, key: string) {
    if (OWNER_ONLY_SETTINGS.includes(key) && !isOwner(c)) throw new AppError('FORBIDDEN', 403, 'Only the center owner can see or change this setting');
  }

  async getSetting(c: JwtClaims, key: string) {
    if (!isSettingKey(key)) throw new AppError('UNKNOWN_SETTING', 404, `Unknown setting: ${key}`);
    this.ownerOnly(c, key);
    return this.run(c, async (db) => {
      const r = (await db.query('SELECT key,value,version,updated_at FROM tenant_settings WHERE key=$1', [key])).rows[0];
      if (r) return r;
      const dflt = (defaultSettings({ tenant_type: 'coaching_center', business_models: [] }) as Record<string, unknown>)[key];
      return { key, value: dflt ?? null, version: 0, updated_at: null };   // never saved: show the default (or null)
    });
  }

  /** Validates against the key's JSON schema, bumps `version` (optimistic concurrency) and emits `settings.updated`. */
  async putSetting(c: JwtClaims, key: string, value: unknown, expectedVersion?: number) {
    if (!isSettingKey(key)) throw new AppError('UNKNOWN_SETTING', 404, `Unknown setting: ${key}`);
    this.ownerOnly(c, key);
    const problems = validateSetting(key, value);
    if (problems.length) throw new AppError('INVALID_SETTING', 422, `Invalid value for ${key}`, problems.map((m) => ({ field: key, message: m })));
    return this.run(c, async (db, t) => {
      const cur = (await db.query('SELECT version, value FROM tenant_settings WHERE key=$1 FOR UPDATE', [key])).rows[0];
      if (expectedVersion !== undefined && (cur?.version ?? 0) !== expectedVersion) throw new AppError('VERSION_CONFLICT', 409, 'The setting was changed by someone else. Reload and retry.');
      const r = (await db.query(
        `INSERT INTO tenant_settings(tenant_id,key,value,updated_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id,key) DO UPDATE SET value=EXCLUDED.value, version=tenant_settings.version+1, updated_by=EXCLUDED.updated_by, updated_at=now()
         RETURNING key,value,version,updated_at`,
        [t, key, JSON.stringify(value), c.sub],
      )).rows[0];
      await audit(db, t, c.sub, 'settings.updated', { key, before: cur?.value ?? null, after: r.value, version: r.version });
      await enqueueEvent(db, { type: 'settings.updated', tenantId: t, actorId: c.sub, payload: { key, version: r.version } }, DB.schema);
      return r;
    });
  }

  // ---------------- operating days ----------------
  private async assertBranch(db: PoolClient, branchId: unknown) {
    if (branchId === undefined || branchId === null) return null;
    if (!uuidLike(branchId) || !(await db.query('SELECT 1 FROM branches WHERE id=$1 AND deleted_at IS NULL', [branchId])).rowCount) throw notFound('Branch');
    return branchId;
  }

  async getOperatingDays(c: JwtClaims, branchId?: string) {
    return this.run(c, async (db) => {
      const b = await this.assertBranch(db, branchId);
      const q = async (id: string | null) => (await db.query(
        `SELECT weekday,is_open,to_char(open_time,'HH24:MI') AS open_time,to_char(close_time,'HH24:MI') AS close_time FROM operating_days WHERE branch_id IS NOT DISTINCT FROM $1 ORDER BY weekday`, [id])).rows;
      let rows = b ? await q(b) : [];
      const inherited = b && rows.length === 0;
      if (!rows.length) rows = await q(null);
      return { branch_id: b, inherited: !!inherited, data: rows };
    });
  }

  async putOperatingDays(c: JwtClaims, d: { branch_id?: string; days: { weekday: number; is_open: boolean; open_time?: string; close_time?: string }[] }) {
    const seen = new Set<number>();
    for (const x of d.days) {
      if (seen.has(x.weekday)) throw new AppError('VALIDATION_ERROR', 422, `Weekday ${x.weekday} is listed twice`);
      seen.add(x.weekday);
      if (x.is_open) {
        if (!x.open_time || !x.close_time) throw new AppError('VALIDATION_ERROR', 422, `Open days need open_time and close_time (weekday ${x.weekday})`);
        if (x.open_time >= x.close_time) throw new AppError('VALIDATION_ERROR', 422, `open_time must be before close_time (weekday ${x.weekday})`);
      }
    }
    await this.run(c, async (db, t) => {
      const b = await this.assertBranch(db, d.branch_id);
      await db.query('DELETE FROM operating_days WHERE branch_id IS NOT DISTINCT FROM $1', [b]);
      for (const x of d.days) await db.query('INSERT INTO operating_days(tenant_id,branch_id,weekday,is_open,open_time,close_time) VALUES ($1,$2,$3,$4,$5,$6)', [t, b, x.weekday, x.is_open, x.is_open ? x.open_time : null, x.is_open ? x.close_time : null]);
    });
    return this.getOperatingDays(c, d.branch_id);
  }

  // ---------------- holidays ----------------
  async listHolidays(c: JwtClaims, q: { from?: string; to?: string; branch_id?: string }) {
    return this.run(c, async (db) => {
      const where = ['true']; const args: unknown[] = [];
      if (q.from) { args.push(q.from); where.push(`holiday_date >= $${args.length}`); }
      if (q.to) { args.push(q.to); where.push(`holiday_date <= $${args.length}`); }
      if (q.branch_id) { await this.assertBranch(db, q.branch_id); args.push(q.branch_id); where.push(`(branch_id = $${args.length} OR branch_id IS NULL)`); }
      return { data: (await db.query(`SELECT id,branch_id,to_char(holiday_date,'YYYY-MM-DD') AS holiday_date,title,kind FROM holidays WHERE ${where.join(' AND ')} ORDER BY holiday_date`, args)).rows };
    });
  }

  async addHoliday(c: JwtClaims, d: { holiday_date: string; title: string; kind?: string; branch_id?: string }) {
    return this.run(c, async (db, t) => {
      const b = await this.assertBranch(db, d.branch_id);
      return (await db.query(`INSERT INTO holidays(tenant_id,branch_id,holiday_date,title,kind) VALUES ($1,$2,$3,$4,$5) RETURNING id,branch_id,to_char(holiday_date,'YYYY-MM-DD') AS holiday_date,title,kind`, [t, b, d.holiday_date, d.title.trim(), d.kind ?? 'holiday'])).rows[0];
    });
  }

  async deleteHoliday(c: JwtClaims, id: string) {
    if (!uuidLike(id)) throw notFound('Holiday');
    const r = await this.run(c, (db) => db.query('DELETE FROM holidays WHERE id=$1', [id]));
    if (!r.rowCount) throw notFound('Holiday');
  }

  // ---------------- academic sessions ----------------
  async listSessions(c: JwtClaims) {
    return this.run(c, async (db) => ({ data: (await db.query(`SELECT id,name,to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date,is_current FROM academic_sessions ORDER BY start_date DESC`)).rows }));
  }

  async createSession(c: JwtClaims, d: { name: string; start_date: string; end_date: string; is_current?: boolean }) {
    if (d.end_date <= d.start_date) throw new AppError('VALIDATION_ERROR', 422, 'end_date must be after start_date');
    return this.run(c, async (db, t) => {
      const first = (await db.query('SELECT count(*)::int n FROM academic_sessions')).rows[0].n === 0;
      const makeCurrent = d.is_current || first;
      if (makeCurrent) await db.query('UPDATE academic_sessions SET is_current=false WHERE is_current');
      return (await db.query(`INSERT INTO academic_sessions(tenant_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5) RETURNING id,name,to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date,is_current`, [t, d.name.trim(), d.start_date, d.end_date, makeCurrent])).rows[0];
    });
  }

  async updateSession(c: JwtClaims, id: string, d: { name?: string; start_date?: string; end_date?: string }) {
    if (!uuidLike(id)) throw notFound('Academic session');
    return this.run(c, async (db) => {
      const cur = (await db.query('SELECT * FROM academic_sessions WHERE id=$1', [id])).rows[0];
      if (!cur) throw notFound('Academic session');
      const start = d.start_date ?? cur.start_date.toISOString().slice(0, 10);
      const end = d.end_date ?? cur.end_date.toISOString().slice(0, 10);
      if (end <= start) throw new AppError('VALIDATION_ERROR', 422, 'end_date must be after start_date');
      return (await db.query(`UPDATE academic_sessions SET name=COALESCE($2,name), start_date=$3, end_date=$4 WHERE id=$1 RETURNING id,name,to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date,is_current`, [id, d.name?.trim() ?? null, start, end])).rows[0];
    });
  }

  async setCurrentSession(c: JwtClaims, id: string) {
    if (!uuidLike(id)) throw notFound('Academic session');
    return this.run(c, async (db) => {
      if (!(await db.query('SELECT 1 FROM academic_sessions WHERE id=$1', [id])).rowCount) throw notFound('Academic session');
      await db.query('UPDATE academic_sessions SET is_current=false WHERE is_current');
      return (await db.query(`UPDATE academic_sessions SET is_current=true WHERE id=$1 RETURNING id,name,to_char(start_date,'YYYY-MM-DD') AS start_date,to_char(end_date,'YYYY-MM-DD') AS end_date,is_current`, [id])).rows[0];
    });
  }
}
