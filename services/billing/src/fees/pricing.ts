import { fromPaisa, toPaisa } from '../lib';

/** Pure price calculation (no database), so every case can be tested on its own. Amounts are strings like "1500.00". */
export const FEE_MODELS = ['monthly', 'per_class', 'subject_monthly', 'batch_monthly', 'one_time', 'installment', 'admission', 'registration', 'exam', 'material', 'custom', 'free', 'scholarship'] as const;
export type FeeModel = (typeof FEE_MODELS)[number];

export const CYCLE: Record<FeeModel, 'monthly' | 'one_time' | 'per_session' | 'custom'> = {
  monthly: 'monthly', subject_monthly: 'monthly', batch_monthly: 'monthly', free: 'monthly', scholarship: 'monthly',
  per_class: 'per_session',
  one_time: 'one_time', installment: 'one_time', admission: 'one_time', registration: 'one_time', exam: 'one_time', material: 'one_time',
  custom: 'custom',
};

/** A rule can name several targets (all must match). The weight decides which of two matching rules is the more specific one. */
export const TARGETS = ['batch_id', 'teacher_id', 'subject_id', 'session_id', 'class_id', 'branch_id'] as const;
export type Target = (typeof TARGETS)[number];
const WEIGHT: Record<Target, number> = { batch_id: 32, teacher_id: 16, subject_id: 8, session_id: 4, class_id: 2, branch_id: 1 };

export type PriceRule = { id: string; amount: string; priority: number } & Partial<Record<Target, string | null>>;
export interface PriceContext { class_id?: string | null; batch_id?: string | null; teacher_id?: string | null; session_id?: string | null; branch_id?: string | null; subject_ids?: string[] }
export interface PriceLine { amount: string; rule_id: string | null; subject_id: string | null }
export interface Price { amount: string; lines: PriceLine[] }

const specificity = (r: PriceRule) => TARGETS.reduce((n, k) => n + (r[k] ? WEIGHT[k] : 0), 0);
const matches = (r: PriceRule, c: PriceContext, subjects: string[]) =>
  TARGETS.every((k) => !r[k] || (k === 'subject_id' ? subjects.includes(r[k]!) : r[k] === c[k]));

/** Highest priority wins; then the more specific rule; then the cheaper one (the student gets the benefit of a tie); then the id. */
function best(rules: PriceRule[], c: PriceContext, subjects: string[]): PriceRule | undefined {
  return rules.filter((r) => matches(r, c, subjects)).sort((a, b) =>
    b.priority - a.priority || specificity(b) - specificity(a) || toPaisa(a.amount) - toPaisa(b.amount) || a.id.localeCompare(b.id))[0];
}

/**
 * The price of one plan for one enrollment (before discounts, task 6.3).
 * A subject-based plan charges each subject of the batch and adds them up; every other plan has one price.
 */
export function resolvePrice(plan: { model: FeeModel; amount: string }, rules: PriceRule[], c: PriceContext): Price {
  if (plan.model === 'free' || plan.model === 'scholarship') return { amount: '0.00', lines: [{ amount: '0.00', rule_id: null, subject_id: null }] };
  const subjects = c.subject_ids ?? [];
  const line = (own: string[], subjectId: string | null): PriceLine => {
    const r = best(rules, c, own);
    return { amount: fromPaisa(toPaisa(r ? r.amount : plan.amount)), rule_id: r?.id ?? null, subject_id: subjectId };
  };
  const lines = plan.model === 'subject_monthly' && subjects.length ? subjects.map((s) => line([s], s)) : [line(subjects, null)];
  return { amount: fromPaisa(lines.reduce((n, l) => n + toPaisa(l.amount), 0)), lines };
}

export interface InstallmentStep { percent: number; due_offset_days: number }

/** Splits an amount by percentages. Every part is rounded down to whole paisa and the last one takes the remainder, so the parts always add up. */
export function splitInstallments(amount: string, steps: InstallmentStep[]): { seq: number; amount: string; due_offset_days: number }[] {
  const total = toPaisa(amount); let used = 0;
  return steps.map((s, i) => {
    const part = i === steps.length - 1 ? total - used : Math.floor((total * s.percent) / 100);
    used += part;
    return { seq: i + 1, amount: fromPaisa(part), due_offset_days: s.due_offset_days };
  });
}
