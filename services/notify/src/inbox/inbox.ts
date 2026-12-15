import { Controller, Get, HttpCode, Inject, Module, Param, Post, Query } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DeliveryLogController, LOG_POOL } from './delivery-log';
import { TemplatesController } from '../email/templates.controller';
import { AppError, CurrentUser, JwtClaims, withTenant } from '../lib';

/** Adds one inbox message for a person (their Auth account). The same event + person is stored once, so a retried event never doubles. */
export async function addInbox(db: PoolClient | undefined, tenantId: string | null, eventId: string, userId: string | null | undefined, m: { kind: string; title: string; body?: string; link?: string }) {
  if (!db || !tenantId || !userId) return false;
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
  const r = await db.query(
    `INSERT INTO notifications (tenant_id, user_id, event_id, kind, title, body, link) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (event_id, user_id) WHERE event_id IS NOT NULL DO NOTHING`,
    [tenantId, userId, eventId || null, m.kind, m.title.slice(0, 200), (m.body ?? '').slice(0, 1000), m.link ?? null]);
  return (r.rowCount ?? 0) > 0;
}

const view = (r: any) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, created_at: r.created_at, read: r.read_at !== null });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unreadOf = async (db: PoolClient, sub: string) => Number((await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [sub])).rows[0].n);

export const POOL = 'NOTIFY_POOL';

/** The caller's own inbox. Everyone signed in (any user type) may read and clear their own messages — and only their own. */
@Controller('notify/notifications')
export class InboxController {
  constructor(@Inject(POOL) private pool: Pool) {}
  private run<T>(c: JwtClaims, fn: (db: PoolClient) => Promise<T>) {
    if (!c.tenant_id) throw new AppError('TENANT_REQUIRED', 403, 'The inbox belongs to a center');
    return withTenant(this.pool, c.tenant_id, fn);
  }

  @Get() list(@CurrentUser() c: JwtClaims, @Query('unread') unread?: string, @Query('limit') limit?: string, @Query('before') before?: string) {
    const n = Math.min(Math.max(parseInt(limit ?? '20', 10) || 20, 1), 100);
    return this.run(c, async (db) => {
      const args: unknown[] = [c.sub]; let where = 'user_id=$1';
      if (unread === 'true' || unread === '1') where += ' AND read_at IS NULL';
      if (before) { if (Number.isNaN(Date.parse(before))) throw new AppError('VALIDATION_ERROR', 422, 'before must be a date'); args.push(before); where += ` AND created_at < $${args.length}`; }
      args.push(n + 1);
      const rows = (await db.query(`SELECT * FROM notifications WHERE ${where} ORDER BY created_at DESC, id LIMIT $${args.length}`, args)).rows;
      return { data: rows.slice(0, n).map(view), unread: await unreadOf(db, c.sub), next_before: rows.length > n ? rows[n - 1].created_at : null };
    });
  }

  @Get('unread-count') count(@CurrentUser() c: JwtClaims) { return this.run(c, async (db) => ({ unread: await unreadOf(db, c.sub) })); }

  @Post('read-all') @HttpCode(200) readAll(@CurrentUser() c: JwtClaims) {
    return this.run(c, async (db) => ({ marked: (await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [c.sub])).rowCount ?? 0 }));
  }

  @Post(':id/read') @HttpCode(200) async read(@CurrentUser() c: JwtClaims, @Param('id') id: string) {
    if (!UUID.test(id)) throw new AppError('NOT_FOUND', 404, 'Notification not found');
    return this.run(c, async (db) => {
      const r = await db.query('UPDATE notifications SET read_at=COALESCE(read_at, now()) WHERE id=$1 AND user_id=$2 RETURNING *', [id, c.sub]);
      if (!r.rows[0]) throw new AppError('NOT_FOUND', 404, 'Notification not found');
      return view(r.rows[0]);
    });
  }
}

@Module({})
export class InboxModule {
  static register(pool: Pool) { return { module: InboxModule, controllers: [InboxController, DeliveryLogController, TemplatesController], providers: [{ provide: POOL, useValue: pool }, { provide: LOG_POOL, useValue: pool }] }; }
}
