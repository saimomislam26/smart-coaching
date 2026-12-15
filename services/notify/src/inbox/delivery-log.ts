import { Controller, Get, Inject, Query } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, CurrentUser, JwtClaims, RequirePermission, keysetPage, keysetWhere, parseKeyset, withTenant } from '../lib';

export const LOG_POOL = 'NOTIFY_LOG_POOL';

export interface DeliveryEntry { tenantId: string | null | undefined; eventId?: string | null; kind: string; recipient: string; subject: string; status: 'sent' | 'failed' | 'skipped'; reason?: string | null }

let pool: Pool | null = null;
/** Set once at start-up; without it (unit tests) logging is a no-op. */
export const setDeliveryLogPool = (p: Pool | null) => { pool = p; };

/** Records one attempt in its own transaction (so it survives a rolled-back event). Never throws: logging must not break delivery. */
export async function logDelivery(e: DeliveryEntry): Promise<void> {
  if (!pool || !e.tenantId) return;
  try {
    await withTenant(pool, e.tenantId, (db) => db.query(
      'INSERT INTO delivery_log (tenant_id, event_id, kind, recipient, subject, status, reason) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [e.tenantId, e.eventId && /^[0-9a-f-]{36}$/i.test(e.eventId) ? e.eventId : null, e.kind.slice(0, 80), e.recipient.slice(0, 120), e.subject.slice(0, 300), e.status, e.reason ? e.reason.slice(0, 500) : null]));
  } catch { /* swallowed on purpose */ }
}

export const RETENTION_DAYS = 90;
/** Removes delivery-log rows older than 90 days (all centers). Returns how many went. Runs daily; see migration 0004 for the policy that allows it. */
export async function purgeOldDeliveries(p: Pool | null = pool): Promise<number> {
  if (!p) return 0;
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.purge', 'on', true)");
    const r = await c.query(`DELETE FROM delivery_log WHERE created_at < now() - make_interval(days => $1)`, [RETENTION_DAYS]);
    await c.query('COMMIT');
    return r.rowCount ?? 0;
  } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
}

type Q = Record<string, string | undefined>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The center's own delivery log (owner: `users.audit.read`). */
@Controller('notify/delivery-log')
export class DeliveryLogController {
  constructor(@Inject(LOG_POOL) private pool: Pool) {}

  @Get() @RequirePermission('users.audit.read')
  list(@CurrentUser() c: JwtClaims, @Query() q: Q) {
    if (!c.tenant_id) throw new AppError('TENANT_REQUIRED', 403, 'The delivery log belongs to a center');
    const cursorMode = q.paging === 'cursor';
    const ks = cursorMode ? parseKeyset(q, 100) : null;
    const page = Math.max(1, Number(q.page ?? 1) || 1); const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20) || 20));
    if (!cursorMode && (page - 1) * limit > 10000) throw new AppError('PAGE_TOO_DEEP', 422, 'Use a filter to narrow the log down.');
    if (q.status && !['sent', 'failed', 'skipped'].includes(q.status)) throw new AppError('VALIDATION_ERROR', 422, 'status must be sent, failed or skipped');
    if (q.from && !DATE.test(q.from)) throw new AppError('VALIDATION_ERROR', 422, 'from must be YYYY-MM-DD');
    if (q.to && !DATE.test(q.to)) throw new AppError('VALIDATION_ERROR', 422, 'to must be YYYY-MM-DD');
    return withTenant(this.pool, c.tenant_id, async (db) => {
      const args: unknown[] = []; const w: string[] = [];
      if (q.kind) { args.push(`${q.kind.replace(/[\\%_]/g, '\\$&')}%`); w.push(`kind LIKE $${args.length}`); }
      if (q.from) { args.push(q.from); w.push(`created_at >= ($${args.length}::date::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
      if (q.to) { args.push(q.to); w.push(`created_at < (($${args.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
      const base = w.length ? 'WHERE ' + w.join(' AND ') : '';
      const counts = { sent: 0, failed: 0, skipped: 0 } as Record<string, number>;
      if (ks) {
        // Cursor mode: no total; the status counts are only worked out for the newest page (they would not change as you go older).
        const wk = [...w]; const ak = [...args];
        if (q.status) { ak.push(q.status); wk.push(`status=$${ak.length}`); }
        const order = keysetWhere(ks, ak, wk);
        const rows = (await db.query(`SELECT id, kind, channel, recipient, subject, status, reason, created_at, created_at::text AS _ts FROM delivery_log ${wk.length ? 'WHERE ' + wk.join(' AND ') : ''} ${order}`, ak)).rows;
        if (!q.cursor) for (const r of (await db.query(`SELECT status, count(*)::int AS n FROM (SELECT status FROM delivery_log ${base} ORDER BY created_at DESC LIMIT 10001) c GROUP BY status`, args)).rows) counts[r.status] = r.n;
        return { ...keysetPage(rows, ks), counts };
      }
      for (const r of (await db.query(`SELECT status, count(*)::int AS n FROM (SELECT status FROM delivery_log ${base} ORDER BY created_at DESC LIMIT 10001) c GROUP BY status`, args)).rows) counts[r.status] = r.n;
      const wl = [...w]; const a2 = [...args];
      if (q.status) { a2.push(q.status); wl.push(`status=$${a2.length}`); }
      const where = wl.length ? 'WHERE ' + wl.join(' AND ') : '';
      const total = Number((await db.query(`SELECT count(*)::int AS n FROM (SELECT 1 FROM delivery_log ${where} LIMIT 10001) c`, a2)).rows[0].n);
      const rows = (await db.query(`SELECT id, kind, channel, recipient, subject, status, reason, created_at FROM delivery_log ${where} ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, a2)).rows;
      return { data: rows, counts, meta: { page, limit, total: Math.min(total, 10000), ...(total > 10000 ? { total_capped: true } : {}), has_more: total > page * limit } };
    });
  }
}
