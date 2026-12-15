import type { JwtClaims } from './claims';
import { AppError } from '../errors';

/** "fees.invoice.create" is granted by exact match, "*", "fees.*" or "fees.invoice.*". */
export function hasPermission(perms: readonly string[], required: string): boolean {
  if (perms.includes('*') || perms.includes(required)) return true;
  const parts = required.split('.');
  for (let i = parts.length - 1; i >= 1; i--) if (perms.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  return false;
}

export const hasAll = (c: JwtClaims, keys: string[]) => keys.every((k) => hasPermission(c.perms ?? [], k));

// ---- data scope helpers (enforced in queries/services, not only controllers) ----

/** Guardians may only touch students linked to them. Everyone else is unaffected by this check. */
export function assertStudentAccess(c: JwtClaims, studentId: string): void {
  if (c.user_type === 'guardian' && !(c.linked_student_ids ?? []).includes(studentId)) {
    throw new AppError('GUARDIAN_NOT_LINKED', 403, 'This student is not linked to your account');
  }
  if (c.user_type === 'student' && c.profile_ref_id !== studentId) {
    throw new AppError('FORBIDDEN', 403, 'You can only access your own record');
  }
}

/** Branch-scoped staff are limited to their branches; empty list = whole tenant. */
export function branchAllowed(c: JwtClaims, branchId: string | null | undefined): boolean {
  const b = c.branch_ids ?? [];
  return b.length === 0 || (!!branchId && b.includes(branchId));
}

/** Student IDs a guardian may query (use in `WHERE student_id = ANY($1)`); null = no student restriction. */
export function studentIdFilter(c: JwtClaims): string[] | null {
  if (c.user_type === 'guardian') return c.linked_student_ids ?? [];
  if (c.user_type === 'student') return c.profile_ref_id ? [c.profile_ref_id] : [];
  return null;
}
