import { describe, it, expect } from 'vitest';
import { signRequest, verifyRequest, MAX_SKEW_MS } from '../src/lib';

const keys = { core: 'secret-core', billing: 'secret-billing' };
const body = JSON.stringify({ a: 1 });

describe('internal request signing', () => {
  it('accepts a correctly signed request and identifies the caller', () => {
    const h = signRequest('secret-core', 'core', 'POST', '/internal/events', body);
    expect(verifyRequest(keys, h, 'POST', '/internal/events', body)).toEqual({ ok: true, caller: 'core' });
  });
  it('rejects tampered body, path, method, wrong secret, unknown caller, missing headers', () => {
    const h = signRequest('secret-core', 'core', 'POST', '/internal/events', body);
    expect(verifyRequest(keys, h, 'POST', '/internal/events', body + ' ').ok).toBe(false);
    expect(verifyRequest(keys, h, 'POST', '/internal/other', body).ok).toBe(false);
    expect(verifyRequest(keys, h, 'GET', '/internal/events', body).ok).toBe(false);
    expect(verifyRequest(keys, signRequest('wrong', 'core', 'POST', '/internal/events', body), 'POST', '/internal/events', body).ok).toBe(false);
    expect(verifyRequest(keys, signRequest('x', 'stranger', 'POST', '/p', body), 'POST', '/p', body).ok).toBe(false);
    expect(verifyRequest(keys, {}, 'POST', '/p', body).ok).toBe(false);
  });
  it('a caller cannot impersonate another caller', () => {
    const h = signRequest('secret-core', 'billing', 'POST', '/p', body); // signed with core secret but claims billing
    expect(verifyRequest(keys, h, 'POST', '/p', body).ok).toBe(false);
  });
  it('rejects replays outside the time window', () => {
    const old = Date.now() - MAX_SKEW_MS - 1000;
    const h = signRequest('secret-core', 'core', 'POST', '/p', body, old);
    expect(verifyRequest(keys, h, 'POST', '/p', body).ok).toBe(false);
  });
});
