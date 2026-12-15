/**
 * Bangladesh mobile numbers. Accepts 01XXXXXXXXX, 8801XXXXXXXXX, +8801XXXXXXXXX
 * (also with spaces/dashes). Operator digit must be 3-9. Returns +8801XXXXXXXXX or null.
 */
export function normalizeBdPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/[\s\-()]/g, '').replace(/^\+/, '');
  const m = /^(?:880|0)?(1[3-9]\d{8})$/.exec(digits);
  return m ? `+880${m[1]}` : null;
}

export const isValidBdPhone = (s: string) => normalizeBdPhone(s) !== null;
