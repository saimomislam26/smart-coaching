const SENSITIVE_KEY = /^(password|passwd|pass|pwd|token|access_token|refresh_token|authorization|cookie|set-cookie|otp|code_hash|password_hash|secret|api_key|apikey|store_passwd|card.*|cvv|pin)$/i;

/** Mask a BD phone: +8801712345678 -> +88017****5678 */
export function maskPhone(v: string): string {
  return v.replace(/(\+?8801\d)\d{4}(\d{4})/g, '$1****$2');
}

/** Deep-copy with sensitive keys replaced by "[REDACTED]" and phone numbers masked. */
export function redactDeep(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') return maskPhone(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  if (value instanceof Error) return value;
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redactDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}
