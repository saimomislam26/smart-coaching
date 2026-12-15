import type { PoolClient } from 'pg';
import { AppError, JwtClaims } from '../lib';
import { LIMIT_KEYS, PlanFeature, PlanInfo, PlanLimits, cheapestWith, enforced, planOrDefault } from './plans';

type Counted = 'students' | 'teachers' | 'branches';
const LIMIT: Record<Counted, keyof PlanLimits> = { students: 'max_active_students', teachers: 'max_teachers', branches: 'max_branches' };
const COUNT_SQL: Record<Counted, string> = {
  students: "SELECT count(*)::int n FROM students WHERE deleted_at IS NULL AND status <> 'alumni'",
  teachers: 'SELECT count(*)::int n FROM teachers WHERE deleted_at IS NULL',
  branches: 'SELECT count(*)::int n FROM branches WHERE deleted_at IS NULL',
};
const LABEL: Record<Counted, string> = { students: 'active students', teachers: 'teachers', branches: 'branches' };
const FEATURE_LABEL: Record<PlanFeature, string> = {
  portal_logins: 'parent, student and teacher logins', waiting_list: 'waiting lists', bulk_actions: 'bulk actions', export_csv: 'CSV export', priority_support: 'priority support',
};

/** Only the center owner knows about plans: everyone else gets a neutral message ("ask the owner") without plan names, prices or numbers. */
export const isOwner = (c?: JwtClaims | null) => !c || (c.roles ?? []).includes('owner');
const neutral = (code: string, field: string) => new AppError(code, 403, 'This center has reached a limit. Please contact the center owner.', [{ field, message: 'Please contact the center owner.' }]);

/** The plan code of the current center (inside its tenant scope). */
export async function currentPlanCode(db: PoolClient, tenantId: string): Promise<string> {
  return (await db.query('SELECT plan_code FROM tenants WHERE id=$1', [tenantId])).rows[0]?.plan_code ?? 'trial';
}
export async function currentPlan(db: PoolClient, tenantId: string): Promise<PlanInfo | undefined> {
  return planOrDefault(db, await currentPlanCode(db, tenantId));
}

/** Refuses to add one more student/teacher/branch when the plan's number is reached. `adding` = how many are about to be created. */
export async function assertRoom(db: PoolClient, tenantId: string, what: Counted, c?: JwtClaims | null, adding = 1): Promise<void> {
  if (!enforced()) return;
  const plan = await currentPlan(db, tenantId);
  const max = plan?.limits[LIMIT[what]] ?? null;
  if (max === null) return;
  const n = (await db.query(COUNT_SQL[what])).rows[0].n as number;
  if (n + adding <= max) return;
  if (!isOwner(c)) throw neutral('PLAN_LIMIT_REACHED', what);
  const m = `Your ${plan!.name} plan allows ${max} ${LABEL[what]}. Upgrade the plan to add more.`;
  throw new AppError('PLAN_LIMIT_REACHED', 403, m, [{ field: what, message: m }]);
}

/** Refuses an ability the plan does not include and (for the owner) says which plan has it. */
export async function assertFeature(db: PoolClient, tenantId: string, f: PlanFeature, c?: JwtClaims | null): Promise<void> {
  if (!enforced()) return;
  const plan = await currentPlan(db, tenantId);
  if (plan?.features.includes(f)) return;
  if (!isOwner(c)) throw neutral('PLAN_FEATURE_UNAVAILABLE', f);
  const up = await cheapestWith(db, f);
  const m = `Your ${plan?.name ?? 'current'} plan does not include ${FEATURE_LABEL[f]}${up ? ` — available from the ${up.name} plan` : ''}.`;
  throw new AppError('PLAN_FEATURE_UNAVAILABLE', 403, m, [{ field: f, message: m }]);
}

/** Numbers for the "plan and usage" card (and the usage alerts). */
export async function usageOf(db: PoolClient) {
  const one = async (sql: string) => (await db.query(sql)).rows[0].n as number;
  return {
    students: await one(COUNT_SQL.students),
    teachers: await one(COUNT_SQL.teachers),
    open_batches: await one("SELECT count(*)::int n FROM batches WHERE deleted_at IS NULL AND status IN ('open','running')"),
    branches: await one(COUNT_SQL.branches),
  };
}
export const USAGE_LIMIT: [keyof Awaited<ReturnType<typeof usageOf>>, keyof PlanLimits][] = [['students', 'max_active_students'], ['teachers', 'max_teachers'], ['open_batches', 'max_active_batches'], ['branches', 'max_branches']];
export { LIMIT_KEYS };
