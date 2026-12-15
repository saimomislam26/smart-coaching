import { describe, it, expect } from 'vitest';
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { JwtVerifier, createTestKeys, hasPermission, assertStudentAccess, branchAllowed, studentIdFilter, AuthGuard, RequirePermission, Public, JwtClaims } from '../src/lib';

describe('permissions', () => {
  it('matches exact and wildcard grants', () => {
    expect(hasPermission(['fees.invoice.create'], 'fees.invoice.create')).toBe(true);
    expect(hasPermission(['fees.*'], 'fees.invoice.create')).toBe(true);
    expect(hasPermission(['fees.invoice.*'], 'fees.invoice.create')).toBe(true);
    expect(hasPermission(['*'], 'anything.at.all')).toBe(true);
    expect(hasPermission(['fees.invoice.read'], 'fees.invoice.create')).toBe(false);
    expect(hasPermission(['fees.payment.*'], 'fees.invoice.create')).toBe(false);
  });
});

const base: JwtClaims = { sub: 'u', tenant_id: 't', user_type: 'staff', roles: [], perms: [] };
describe('scope helpers', () => {
  it('guardian can only access linked students', () => {
    const g = { ...base, user_type: 'guardian' as const, linked_student_ids: ['s1'] };
    expect(() => assertStudentAccess(g, 's1')).not.toThrow();
    expect(() => assertStudentAccess(g, 's2')).toThrowError(/not linked/);
    expect(studentIdFilter(g)).toEqual(['s1']);
  });
  it('student only own record; staff unrestricted', () => {
    expect(() => assertStudentAccess({ ...base, user_type: 'student', profile_ref_id: 's1' }, 's2')).toThrow();
    expect(() => assertStudentAccess(base, 'anything')).not.toThrow();
    expect(studentIdFilter(base)).toBeNull();
  });
  it('branch scope', () => {
    expect(branchAllowed({ ...base, branch_ids: ['b1'] }, 'b1')).toBe(true);
    expect(branchAllowed({ ...base, branch_ids: ['b1'] }, 'b2')).toBe(false);
    expect(branchAllowed(base, 'b2')).toBe(true);
  });
});

describe('JWT verify + guard', () => {
  class Ctl { read() {} open() {} plain() {} }
  // apply decorators manually (test files are not compiled with experimentalDecorators)
  const d = (m: keyof Ctl) => Object.getOwnPropertyDescriptor(Ctl.prototype, m)!;
  (RequirePermission('students.profile.read') as any)(Ctl.prototype, 'read', d('read'));
  (Public() as any)(Ctl.prototype, 'open', d('open'));
  const ctxFor = (c: any, method: keyof Ctl, auth?: string) => {
    const req: any = { headers: auth ? { authorization: auth } : {} };
    return { req, ctx: { getHandler: () => Ctl.prototype[method], getClass: () => Ctl, switchToHttp: () => ({ getRequest: () => req }) } as any };
  };

  it('accepts a valid token with the permission and attaches the user', async () => {
    const k = await createTestKeys();
    const guard = new AuthGuard(new Reflector(), await JwtVerifier.fromPublicKeyPem(k.publicPem));
    const token = await k.sign({ sub: 'u1', tenant_id: 't1', perms: ['students.*'] });
    const { req, ctx } = ctxFor(null, 'read', `Bearer ${token}`);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user.tenant_id).toBe('t1');
  });
  it('403 when permission missing, 401 when no/invalid/expired/forged token, public routes open', async () => {
    const k = await createTestKeys(); const other = await createTestKeys();
    const guard = new AuthGuard(new Reflector(), await JwtVerifier.fromPublicKeyPem(k.publicPem));
    const noPerm = await k.sign({ sub: 'u', tenant_id: 't', perms: ['fees.*'] });
    await expect(guard.canActivate(ctxFor(null, 'read', `Bearer ${noPerm}`).ctx)).rejects.toMatchObject({ status: 403 });
    await expect(guard.canActivate(ctxFor(null, 'read').ctx)).rejects.toMatchObject({ status: 401 });
    await expect(guard.canActivate(ctxFor(null, 'read', 'Bearer garbage').ctx)).rejects.toMatchObject({ status: 401 });
    const forged = await other.sign({ sub: 'u', tenant_id: 't', perms: ['*'] });
    await expect(guard.canActivate(ctxFor(null, 'read', `Bearer ${forged}`).ctx)).rejects.toMatchObject({ status: 401 });
    const expired = await k.sign({ sub: 'u', perms: ['*'] }, '-1m');
    await expect(guard.canActivate(ctxFor(null, 'plain', `Bearer ${expired}`).ctx)).rejects.toMatchObject({ status: 401 });
    await expect(guard.canActivate(ctxFor(null, 'open').ctx)).resolves.toBe(true);
  });
});
