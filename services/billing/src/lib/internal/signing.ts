import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Service-to-service request signing (HMAC-SHA256). Each caller has its own secret known to the callee.
 * Signed string: `${timestamp}.${METHOD}.${path}.${sha256(body)}`  -> tampering or replay (>5 min) is rejected.
 */
export const MAX_SKEW_MS = 5 * 60 * 1000;

const bodyHash = (body: string | Buffer | undefined) => createHash('sha256').update(body ?? '').digest('hex');

export function signRequest(secret: string, caller: string, method: string, path: string, body: string | Buffer | undefined, now = Date.now()) {
  const ts = String(now);
  const sig = createHmac('sha256', secret).update(`${ts}.${method.toUpperCase()}.${path}.${bodyHash(body)}`).digest('hex');
  return { 'x-internal-caller': caller, 'x-internal-ts': ts, 'x-internal-sig': sig };
}

export function verifyRequest(
  keys: Record<string, string>,
  headers: Record<string, string | string[] | undefined>,
  method: string, path: string, body: string | Buffer | undefined, now = Date.now(),
): { ok: true; caller: string } | { ok: false; reason: string } {
  const caller = String(headers['x-internal-caller'] ?? '');
  const ts = String(headers['x-internal-ts'] ?? '');
  const sig = String(headers['x-internal-sig'] ?? '');
  const secret = keys[caller];
  if (!caller || !ts || !sig || !secret) return { ok: false, reason: 'unknown caller or missing headers' };
  if (!/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > MAX_SKEW_MS) return { ok: false, reason: 'timestamp outside allowed window' };
  const expected = createHmac('sha256', secret).update(`${ts}.${method.toUpperCase()}.${path}.${bodyHash(body)}`).digest();
  const given = Buffer.from(sig, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'bad signature' };
  return { ok: true, caller };
}

/** Parse INTERNAL_KEYS env: {"core":"secret", ...} = callers allowed to call THIS service. */
export function parseInternalKeys(raw = process.env.INTERNAL_KEYS): Record<string, string> {
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
