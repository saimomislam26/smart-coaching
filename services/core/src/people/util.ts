import type { PoolClient } from 'pg';
import { AppError, normalizeBdPhone, notFound } from '../lib';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Row = Record<string, any>;
export const bad = (field: string, message: string) => new AppError('VALIDATION_ERROR', 422, message, [{ field, message }]);

/** The id must be a live row of THIS center (foreign keys alone do not stop a pointer into another center's rows; RLS hides them, so "not found" is exact). */
export async function own(db: PoolClient, table: string, id: unknown, label: string, field?: string, live = true): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id) || !(await db.query(`SELECT 1 FROM ${table} WHERE id=$1 ${live ? 'AND deleted_at IS NULL' : ''}`, [id])).rowCount) {
    throw field ? bad(field, `${label} not found`) : notFound(label);
  }
}

/** Phone → canonical 01XXXXXXXXX, or null when empty. Anything else is a 422. */
export function phoneOf(v: unknown, field = 'phone'): string | null {
  if (v === undefined || v === null || v === '') return null;
  const p = normalizeBdPhone(String(v));
  if (!p) throw bad(field, 'Enter a valid Bangladesh mobile number');
  return p;
}

export const clean = (v: unknown) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v);

/** `LIKE` pattern with the wildcard characters in user text escaped. */
export const like = (s: string) => `%${s.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
