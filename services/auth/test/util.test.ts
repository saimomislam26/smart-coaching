import { describe, it, expect } from 'vitest';
import { normalizeBdPhone, toPaisa, fromPaisa, addMoney, parsePage } from '../src/lib';

describe('BD phone', () => {
  it.each([
    ['01712345678', '+8801712345678'],
    ['+880 1712-345678', '+8801712345678'],
    ['8801912345678', '+8801912345678'],
  ])('normalizes %s', (i, o) => expect(normalizeBdPhone(i)).toBe(o));
  it.each(['0171234567', '01212345678', '12345', '', 'abc'])('rejects %s', (i) => expect(normalizeBdPhone(i)).toBeNull());
});
describe('money', () => {
  it('avoids float errors', () => { expect(addMoney('0.10', '0.20')).toBe('0.30'); expect(toPaisa('1500.00')).toBe(150000); expect(fromPaisa(1)).toBe('0.01'); });
});
describe('pagination', () => {
  it('clamps', () => { expect(parsePage({ page: 0, limit: 1000 })).toEqual({ page: 1, limit: 100, offset: 0 }); expect(parsePage({ page: '3', limit: '10' }).offset).toBe(20); });
});
