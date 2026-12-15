import { describe, it, expect } from 'vitest';
import { resolvePrice, splitInstallments, CYCLE, FEE_MODELS, FeeModel, PriceContext, PriceRule } from '../src/fees/pricing';
import { PaymentGatewayFactory, PaymentGateway, GatewayProvider } from '../src/payments/gateway';

const ctx: PriceContext = { class_id: 'c9', batch_id: 'b1', teacher_id: 't1', session_id: 's26', branch_id: 'br1', subject_ids: ['math', 'phy'] };
let n = 0;
const rule = (amount: string, o: Partial<PriceRule> = {}): PriceRule => ({ id: o.id ?? `r${String(++n).padStart(3, '0')}`, priority: 0, amount, ...o });
const price = (rules: PriceRule[], c: PriceContext = ctx, model: FeeModel = 'monthly', amount = '1000') => resolvePrice({ model, amount }, rules, c).amount;

describe('one price', () => {
  it.each<[string, PriceRule[], string]>([
    ['no rules: the plan amount', [], '1000.00'],
    ['class rule', [rule('900', { class_id: 'c9' })], '900.00'],
    ['batch rule', [rule('1200', { batch_id: 'b1' })], '1200.00'],
    ['subject rule', [rule('800', { subject_id: 'phy' })], '800.00'],
    ['teacher rule', [rule('1500', { teacher_id: 't1' })], '1500.00'],
    ['session rule', [rule('1100', { session_id: 's26' })], '1100.00'],
    ['branch rule', [rule('950', { branch_id: 'br1' })], '950.00'],
    ['a rule for another class is ignored', [rule('1', { class_id: 'c10' })], '1000.00'],
    ['a rule for another subject is ignored', [rule('1', { subject_id: 'bio' })], '1000.00'],
    ['all targets of a rule must match', [rule('1', { class_id: 'c9', batch_id: 'b2' })], '1000.00'],
    ['combined rule that matches', [rule('700', { class_id: 'c9', subject_id: 'math' })], '700.00'],
    ['batch beats class', [rule('900', { class_id: 'c9' }), rule('1200', { batch_id: 'b1' })], '1200.00'],
    ['teacher beats subject', [rule('800', { subject_id: 'math' }), rule('1500', { teacher_id: 't1' })], '1500.00'],
    ['subject beats class', [rule('900', { class_id: 'c9' }), rule('800', { subject_id: 'math' })], '800.00'],
    ['class beats branch', [rule('950', { branch_id: 'br1' }), rule('900', { class_id: 'c9' })], '900.00'],
    ['class + branch beats class alone', [rule('900', { class_id: 'c9' }), rule('850', { class_id: 'c9', branch_id: 'br1' })], '850.00'],
    ['batch beats every smaller target together', [rule('1200', { batch_id: 'b1' }), rule('1', { teacher_id: 't1', subject_id: 'math', session_id: 's26', class_id: 'c9', branch_id: 'br1' })], '1200.00'],
    ['priority beats specificity', [rule('1200', { batch_id: 'b1' }), rule('900', { class_id: 'c9', priority: 5 })], '900.00'],
    ['equal rank: the cheaper price', [rule('900', { subject_id: 'math' }), rule('800', { subject_id: 'phy' })], '800.00'],
    ['a rule can make it free', [rule('0', { batch_id: 'b1' })], '0.00'],
    ['paisa are kept', [rule('999.99', { batch_id: 'b1' })], '999.99'],
  ])('%s', (_name, rules, expected) => expect(price(rules)).toBe(expected));

  it('a rule never matches a value the enrollment does not have', () => {
    expect(price([rule('1', { teacher_id: 't1' }), rule('2', { class_id: 'c9' })], { subject_ids: [] })).toBe('1000.00');
  });
  it('the result does not depend on the order of the rules', () => {
    const rules = [rule('900', { class_id: 'c9', id: 'b' }), rule('900', { class_id: 'c9', id: 'a' })];
    expect(resolvePrice({ model: 'monthly', amount: '1' }, rules, ctx).lines[0].rule_id).toBe('a');
    expect(resolvePrice({ model: 'monthly', amount: '1' }, [...rules].reverse(), ctx).lines[0].rule_id).toBe('a');
  });
  it.each(['free', 'scholarship'] as FeeModel[])('a %s plan is always zero', (m) => expect(price([rule('500', { batch_id: 'b1' })], ctx, m)).toBe('0.00'));
});

describe('subject-based plans', () => {
  it('charge every subject of the batch', () => expect(price([], ctx, 'subject_monthly', '500')).toBe('1000.00'));
  it('price each subject by its own rule', () => {
    const r = resolvePrice({ model: 'subject_monthly', amount: '500' }, [rule('700', { subject_id: 'phy' })], ctx);
    expect(r.amount).toBe('1200.00');
    expect(r.lines.map((l) => [l.subject_id, l.amount])).toEqual([['math', '500.00'], ['phy', '700.00']]);
  });
  it('apply a batch rule to each subject', () => expect(price([rule('300', { batch_id: 'b1' })], ctx, 'subject_monthly')).toBe('600.00'));
  it('charge once when the batch has no subject', () => expect(price([], { batch_id: 'b1', subject_ids: [] }, 'subject_monthly', '500')).toBe('500.00'));
});

describe('installments', () => {
  const steps = (p: number[]) => p.map((percent, i) => ({ percent, due_offset_days: i * 30 }));
  it('splits by percentage', () => expect(splitInstallments('1000', steps([40, 30, 30])).map((x) => x.amount)).toEqual(['400.00', '300.00', '300.00']));
  it('the last part takes the remainder so the parts add up', () => expect(splitInstallments('100', steps([33.33, 33.33, 33.34])).map((x) => x.amount)).toEqual(['33.33', '33.33', '33.34']));
  it('never loses a paisa', () => expect(splitInstallments('0.05', steps([50, 50])).map((x) => x.amount)).toEqual(['0.02', '0.03']));
});

it('every fee model has a billing cycle', () => expect(FEE_MODELS.every((m) => CYCLE[m])).toBe(true));

describe('payment gateway factory', () => {
  const fake = (code: string): GatewayProvider => ({ code, requiredSettings: ['key'], create: (s, mode) => ({ code, async initiate() { return { redirectUrl: `https://${mode}.example/${s.key}` }; }, async verify() { return { status: 'paid', transactionId: 'x', amount: '1.00', currency: 'BDT', raw: {} }; } }) as PaymentGateway });
  it('creates the registered provider with the given settings', async () => {
    const f = new PaymentGatewayFactory().register(fake('alpha')).register(fake('beta'));
    expect(f.available()).toEqual(['alpha', 'beta']);
    expect((await f.create('beta', { key: 'k1' }, 'sandbox').initiate({} as any)).redirectUrl).toBe('https://sandbox.example/k1');
  });
  it('refuses an unknown provider, missing settings, a bad code and a double registration', () => {
    const f = new PaymentGatewayFactory().register(fake('alpha'));
    expect(() => f.create('nope', {}, 'sandbox')).toThrow(/not available/);
    expect(() => f.create('alpha', { key: ' ' }, 'live')).toThrow(/missing: key/);
    expect(() => f.register(fake('Bad Code'))).toThrow(/Invalid/);
    expect(() => f.register(fake('alpha'))).toThrow(/already/);
  });
});
