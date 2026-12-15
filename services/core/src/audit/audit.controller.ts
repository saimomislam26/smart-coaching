import { Controller, Get, Inject, Injectable, Query, Res } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, CurrentUser, JwtClaims, RequirePermission, keysetPage, keysetWhere, paged, parseKeyset, parsePage, withTenant } from '../lib';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { audit } from '../people/audit';
import { toCsv } from '../people/csv';

type Q = Record<string, string | undefined>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuditService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}
  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>) { const t = tenantOf(c); return withTenant(this.pool, t, (db) => fn(db, t)); }

  /** `action=students.` matches everything that starts with it; dates are the center's local days (Asia/Dhaka). */
  private where(q: Q) {
    const args: unknown[] = []; const w: string[] = [];
    if (q.action) { args.push(`${q.action.replace(/[\\%_]/g, '\\$&')}%`); w.push(`action LIKE $${args.length}`); }
    if (q.actor_id) { if (!UUID.test(q.actor_id)) throw new AppError('VALIDATION_ERROR', 422, 'actor_id must be a user id'); args.push(q.actor_id); w.push(`actor_id=$${args.length}`); }
    if (q.from) { if (!DATE.test(q.from)) throw new AppError('VALIDATION_ERROR', 422, 'from must be YYYY-MM-DD'); args.push(q.from); w.push(`created_at >= ($${args.length}::date::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
    if (q.to) { if (!DATE.test(q.to)) throw new AppError('VALIDATION_ERROR', 422, 'to must be YYYY-MM-DD'); args.push(q.to); w.push(`created_at < (($${args.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
    return { args, sql: w.length ? 'WHERE ' + w.join(' AND ') : '' };
  }

  /** `paging=cursor` (+ optional `cursor`) walks the trail newest → oldest at any depth without counting; otherwise page / limit with a capped total. */
  list(c: JwtClaims, q: Q) {
    if (q.paging === 'cursor') return this.cursorList(c, q);
    const p = parsePage(q, 100);
    return this.run(c, async (db) => {
      const { args, sql } = this.where(q);
      const total = Number((await db.query(`SELECT count(*)::int AS n FROM (SELECT 1 FROM audit_log ${sql} LIMIT 10001) c`, args)).rows[0].n);
      const rows = (await db.query(`SELECT id, actor_id, action, detail, created_at FROM audit_log ${sql} ORDER BY created_at DESC, id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  private cursorList(c: JwtClaims, q: Q) {
    const k = parseKeyset(q, 100);
    return this.run(c, async (db) => {
      const { args, sql } = this.where(q);
      const w = sql ? [sql.replace(/^WHERE /, '')] : [];
      const order = keysetWhere(k, args, w);
      const rows = (await db.query(`SELECT id, actor_id, action, detail, created_at, created_at::text AS _ts FROM audit_log ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ${order}`, args)).rows;
      return keysetPage(rows, k);
    });
  }

  /** Up to 5 000 newest lines as CSV; the export itself is written to the trail. */
  export(c: JwtClaims, q: Q) {
    return this.run(c, async (db, t) => {
      const { args, sql } = this.where(q);
      const rows = (await db.query(`SELECT actor_id, action, detail, created_at FROM audit_log ${sql} ORDER BY created_at DESC, id DESC LIMIT 5000`, args)).rows;
      await audit(db, t, c.sub, 'audit.export', { rows: rows.length, filters: { action: q.action ?? null, actor_id: q.actor_id ?? null, from: q.from ?? null, to: q.to ?? null } });
      return toCsv(['time', 'actor_id', 'action', 'detail'], rows.map((r) => [new Date(r.created_at).toISOString(), r.actor_id ?? '', r.action, JSON.stringify(r.detail)]));
    });
  }
}

/** The center's audit trail: who did what, with before / after where it applies. Owner-only by default (`users.audit.read`). */
@Controller('audit-log')
export class AuditController {
  constructor(@Inject(AuditService) private svc: AuditService) {}
  @Get() @RequirePermission('users.audit.read') list(@CurrentUser() u: JwtClaims, @Query() q: Q) { return this.svc.list(u, q); }
  @Get('export') @RequirePermission('users.audit.read') async export(@CurrentUser() u: JwtClaims, @Query() q: Q, @Res({ passthrough: true }) res: any) {
    const content = await this.svc.export(u, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"'); res.setHeader('Cache-Control', 'no-store');
    return '﻿' + content;
  }
}
