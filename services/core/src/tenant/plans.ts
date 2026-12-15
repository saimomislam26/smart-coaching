import type { Pool, PoolClient } from 'pg';

/**
 * Plan catalog — lives in the `plans` table (edited by the platform team in the admin panel). This file holds the shape, the fixed list of
 * abilities a plan can switch on, and the helpers that read plans. `null` limit = no limit.
 *
 * Idea behind the seeded tiers (Bangladesh coaching centers; prices are suggestions until the owner confirms them):
 * trial = everything of Standard with small numbers; Basic = solo tutor / small center (core + import + logins);
 * Standard = growing center (bigger numbers + waiting lists, bulk actions, export, 3 branches); Premium = no numbers + priority support.
 */
export interface PlanLimits {
  max_active_students: number | null;     // students that are not deleted and not alumni
  max_teachers: number | null;
  max_active_batches: number | null;      // batches that are open or running
  max_branches: number | null;
  max_import_rows: number | null;         // rows in ONE import file
}
export const LIMIT_KEYS: (keyof PlanLimits)[] = ['max_active_students', 'max_teachers', 'max_active_batches', 'max_branches', 'max_import_rows'];
/** Switchable abilities. (Attendance, fees, SMS … get their own entries when those modules exist.) */
export const PLAN_FEATURES = ['portal_logins', 'waiting_list', 'bulk_actions', 'export_csv', 'priority_support'] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

export interface PlanInfo {
  code: string; name: string; name_bn: string | null; description: string | null; description_bn: string | null;
  price_bdt: number; period_days: number; limits: PlanLimits; features: PlanFeature[]; is_active: boolean; sort_order: number;
}
type Q = Pick<Pool | PoolClient, 'query'>;

/** Days before the end date when the owner is reminded. */
export const REMINDER_DAYS = 3;
/** The plan a new center gets when it does not choose one. */
export const DEFAULT_PLAN = 'trial';

export function toPlan(r: any): PlanInfo {
  const limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, r.limits?.[k] ?? null])) as unknown as PlanLimits;
  return {
    code: r.code, name: r.name, name_bn: r.name_bn ?? null, description: r.description ?? null, description_bn: r.description_bn ?? null,
    price_bdt: r.price_bdt, period_days: r.period_days, limits, features: (r.features ?? []).filter((f: string) => (PLAN_FEATURES as readonly string[]).includes(f)),
    is_active: r.is_active, sort_order: r.sort_order,
  };
}

export async function listPlans(q: Q, opts: { onlyActive?: boolean } = {}): Promise<PlanInfo[]> {
  const rows = (await q.query(`SELECT * FROM plans ${opts.onlyActive ? 'WHERE is_active' : ''} ORDER BY sort_order, price_bdt, code`)).rows;
  return rows.map(toPlan);
}
export async function getPlan(q: Q, code: string): Promise<PlanInfo | undefined> {
  const r = (await q.query('SELECT * FROM plans WHERE code=$1', [code])).rows[0];
  return r ? toPlan(r) : undefined;
}
/** The plan of a center; a center whose plan row is gone is treated like the default plan (never "unlimited by accident"). */
export async function planOrDefault(q: Q, code: string): Promise<PlanInfo | undefined> {
  return (await getPlan(q, code)) ?? (await getPlan(q, DEFAULT_PLAN)) ?? (await listPlans(q))[0];
}
/** The cheapest ACTIVE paid plan that includes a feature (used in the "available from …" message). */
export async function cheapestWith(q: Q, f: PlanFeature): Promise<PlanInfo | undefined> {
  return (await listPlans(q, { onlyActive: true })).filter((p) => p.price_bdt > 0 && p.features.includes(f)).sort((a, b) => a.price_bdt - b.price_bdt)[0];
}

/** Development/test switch only: `PLAN_LIMITS_ENFORCED=false` turns off the new limits and feature gates (open batches are always enforced). */
export const enforced = () => process.env.PLAN_LIMITS_ENFORCED !== 'false';
