import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, notFound, paged, parsePage, withTenant } from '../lib';
import { CYCLE, FeeModel, PriceContext, PriceRule, TARGETS, resolvePrice, splitInstallments } from './pricing';

export const PG_POOL = 'BILLING_PG_POOL';
type Row = Record<string, any>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (field: string, message: string) => new AppError('VALIDATION_ERROR', 422, message, [{ field, message }]);
const FIELDS = ['name', 'code', 'model', 'amount', 'due_day', 'grace_days', 'late_fee_type', 'late_fee_value', 'installment_template', 'is_active'] as const;
const COLS = `id, name, code, model, amount, billing_cycle, due_day, grace_days, late_fee_type, late_fee_value, installment_template, is_active, created_at, updated_at`;

@Injectable()
export class FeePlansService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>): Promise<T> {
    if (!c.tenant_id) throw new AppError('TENANT_ONLY', 403, 'This is for a coaching center account');
    const t = c.tenant_id;
    return withTenant(this.pool, t, (db) => fn(db, t));
  }
  private async plan(db: PoolClient, id: string, lock = false): Promise<Row> {
    const p = UUID.test(id) ? (await db.query(`SELECT ${COLS} FROM fee_plans WHERE id=$1 AND deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0] : null;
    if (!p) throw notFound('Fee plan');
    return p;
  }
  private async rules(db: PoolClient, planId: string): Promise<PriceRule[]> {
    return (await db.query(`SELECT id, ${TARGETS.join(', ')}, amount, priority FROM fee_plan_rules WHERE fee_plan_id=$1 ORDER BY priority DESC, amount, id`, [planId])).rows;
  }
  private async detail(db: PoolClient, id: string) { return { ...(await this.plan(db, id)), rules: await this.rules(db, id) }; }

  /** Rules that span several fields, checked on the plan as it would be saved. */
  private check(p: Row) {
    if (p.late_fee_type !== 'none' && !(Number(p.late_fee_value) > 0)) throw bad('late_fee_value', 'Enter the late fee');
    if (p.late_fee_type === 'percent' && Number(p.late_fee_value) > 100) throw bad('late_fee_value', 'A percentage cannot be more than 100');
    if (p.model === 'installment') {
      const steps = p.installment_template;
      if (!Array.isArray(steps) || steps.length < 2) throw bad('installment_template', 'An installment plan needs at least two parts');
      if (Math.round(steps.reduce((n: number, s: Row) => n + Number(s.percent), 0) * 100) !== 10000) throw bad('installment_template', 'The parts must add up to 100%');
      if (steps.some((s: Row, i: number) => i && s.due_offset_days < steps[i - 1].due_offset_days)) throw bad('installment_template', 'Each part must be due on or after the one before');
    }
  }
  /** Values that follow from the model, so they can never disagree with it. */
  private normalize(p: Row): Row {
    const free = p.model === 'free' || p.model === 'scholarship';
    return {
      ...p,
      name: String(p.name).trim(), code: p.code?.trim() || null,
      amount: free ? '0' : p.amount ?? '0',
      due_day: p.due_day ?? null, grace_days: p.grace_days ?? 0,
      late_fee_type: free ? 'none' : p.late_fee_type ?? 'none',
      late_fee_value: free || (p.late_fee_type ?? 'none') === 'none' ? '0' : p.late_fee_value ?? '0',
      installment_template: p.model === 'installment' ? p.installment_template : null,
      is_active: p.is_active ?? true,
    };
  }
  private values(p: Row) { return [...FIELDS.map((k) => (k === 'installment_template' && p[k] ? JSON.stringify(p[k]) : p[k])), CYCLE[p.model as FeeModel]]; }
  private duplicate(e: any): never {
    if (e?.code === '23505') throw new AppError('FEE_PLAN_EXISTS', 409, 'A fee plan with this name or code already exists');
    throw e;
  }

  list(c: JwtClaims, q: Row = {}) {
    return this.run(c, async (db) => {
      const p = parsePage(q, 100);
      const where = ['deleted_at IS NULL'];
      if (q.active === 'true') where.push('is_active');
      const w = where.join(' AND ');
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM fee_plans WHERE ${w} LIMIT 10001) c`)).rows[0].n;
      const rows = (await db.query(`SELECT ${COLS}, (SELECT count(*)::int FROM fee_plan_rules r WHERE r.fee_plan_id = fee_plans.id) AS rule_count
        FROM fee_plans WHERE ${w} ORDER BY is_active DESC, lower(name) LIMIT ${p.limit} OFFSET ${p.offset}`)).rows;
      return paged(rows, total, p);
    });
  }
  get(c: JwtClaims, id: string) { return this.run(c, (db) => this.detail(db, id)); }

  create(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      const p = this.normalize(d); this.check(p);
      const cols = [...FIELDS, 'billing_cycle'];
      const r = await db.query(`INSERT INTO fee_plans(tenant_id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [t, ...this.values(p)]).catch((e) => this.duplicate(e));
      return this.detail(db, r.rows[0].id);
    });
  }

  update(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db) => {
      const before = await this.plan(db, id, true);
      const changes = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
      const p = this.normalize({ ...before, ...changes }); this.check(p);
      const cols = [...FIELDS, 'billing_cycle'];
      await db.query(`UPDATE fee_plans SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [id, ...this.values(p)]).catch((e) => this.duplicate(e));
      return this.detail(db, id);
    });
  }

  async remove(c: JwtClaims, id: string) {
    await this.run(c, async (db) => {
      await this.plan(db, id, true);
      if ((await db.query("SELECT 1 FROM fee_assignments WHERE fee_plan_id=$1 AND status <> 'ended' LIMIT 1", [id])).rowCount) throw new AppError('FEE_PLAN_IN_USE', 409, 'Students are still on this fee plan');
      await db.query('UPDATE fee_plans SET deleted_at=now(), is_active=false WHERE id=$1', [id]);
    });
  }

  /** Replaces all price overrides of a plan. */
  putRules(c: JwtClaims, id: string, rules: Row[]) {
    return this.run(c, async (db, t) => {
      await this.plan(db, id, true);
      const seen = new Set<string>();
      rules.forEach((r, i) => {
        if (!TARGETS.some((k) => r[k])) throw bad(`rules.${i}`, 'Choose what this price is for');
        const key = JSON.stringify([r.priority ?? 0, ...TARGETS.map((k) => r[k] ?? null)]);
        if (seen.has(key)) throw bad(`rules.${i}`, 'There is already a price for exactly this');
        seen.add(key);
      });
      await db.query('DELETE FROM fee_plan_rules WHERE fee_plan_id=$1', [id]);
      for (const r of rules) {
        await db.query(`INSERT INTO fee_plan_rules(tenant_id, fee_plan_id, ${TARGETS.join(', ')}, amount, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [t, id, ...TARGETS.map((k) => r[k] ?? null), r.amount, r.priority ?? 0]);
      }
      await db.query('UPDATE fee_plans SET updated_at=now() WHERE id=$1', [id]);
      return this.detail(db, id);
    });
  }

  /** What this plan would charge: for a real enrollment (from Billing's own copy), or for a class / batch / subjects typed in. */
  preview(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db) => {
      const plan = await this.plan(db, id);
      let ctx: PriceContext = d;
      if (d.enrollment_id) {
        const e = (await db.query('SELECT class_id, batch_id, teacher_id, session_id, branch_id, subject_ids::text[] AS subject_ids FROM enrollment_refs WHERE enrollment_id=$1', [d.enrollment_id])).rows[0];
        if (!e) throw bad('enrollment_id', 'Enrollment not found');
        ctx = e;
      }
      const price = resolvePrice({ model: plan.model, amount: plan.amount }, await this.rules(db, id), ctx);
      return {
        fee_plan_id: id, model: plan.model, billing_cycle: plan.billing_cycle, currency: 'BDT', ...price,
        installments: plan.model === 'installment' ? splitInstallments(price.amount, plan.installment_template) : [],
      };
    });
  }
}
