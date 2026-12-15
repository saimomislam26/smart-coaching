import { Body, Controller, Get, HttpCode, Inject, Injectable, Param, Post } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { Pool, PoolClient } from 'pg';
import { CurrentUser, JwtClaims, RequirePermission, enqueueEvent, notFound, withTenant } from '../lib';
import { DB } from '../db-schema';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { noticeChannels } from '../tenant/notify-prefs';
import { audit } from '../people/audit';
import { UUID, clean } from '../people/util';

class AnnounceDto {
  @IsString() @MinLength(2) @MaxLength(120) title!: string;
  @IsString() @MinLength(2) @MaxLength(2000) message!: string;
}

@Injectable()
export class AnnouncementsService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}
  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>) { const t = tenantOf(c); return withTenant(this.pool, t, (db) => fn(db, t)); }
  private async batch(db: PoolClient, id: string) {
    const b = UUID.test(id) ? (await db.query('SELECT id, name, status FROM batches WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0] : null;
    if (!b) throw notFound('Batch');
    return b;
  }

  list(c: JwtClaims, batchId: string) {
    return this.run(c, async (db) => {
      await this.batch(db, batchId);
      return { data: (await db.query('SELECT id, title, message, recipient_count, created_by, created_at FROM announcements WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 50', [batchId])).rows };
    });
  }

  /**
   * Tells everyone in a batch: its approved students (and their guardians) and its teachers — one message per person, by email and in the app, as the
   * center's notification settings allow. The text is kept; Notify delivers from the `announcement.batch` event.
   */
  send(c: JwtClaims, batchId: string, d: AnnounceDto) {
    return this.run(c, async (db, t) => {
      const b = await this.batch(db, batchId);
      const channels = await noticeChannels(db, 'announcements');
      const people = (await db.query(
        `SELECT lower(coalesce(email, user_id::text)) AS key, email, name, role, user_id FROM (
           SELECT st.email, st.name, 'student' AS role, st.user_id FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL AND st.status='active' WHERE e.batch_id=$1 AND e.status='approved'
           UNION ALL
           SELECT g.email, g.name, 'guardian', g.user_id FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL AND st.status='active'
             JOIN student_guardians sg ON sg.student_id=st.id JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL WHERE e.batch_id=$1 AND e.status='approved'
           UNION ALL
           SELECT th.email, th.name, 'teacher', th.user_id FROM batch_teachers bt JOIN teachers th ON th.id=bt.teacher_id AND th.deleted_at IS NULL WHERE bt.batch_id=$1
         ) q WHERE email IS NOT NULL OR user_id IS NOT NULL ORDER BY key, (role IN ('student','guardian')) DESC`, [batchId])).rows;
      const seen = new Set<string>(); const recipients: { email: string | null; name: string; role: string; user_id: string | null }[] = [];
      for (const r of people) { if (seen.has(r.key)) continue; seen.add(r.key); recipients.push({ email: r.email ?? null, name: r.name, role: r.role, user_id: r.user_id ?? null }); }
      const title = clean(d.title)!; const message = clean(d.message)!;
      const told = channels ? recipients.length : 0;
      const row = (await db.query('INSERT INTO announcements(tenant_id,batch_id,title,message,recipient_count,created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, title, message, recipient_count, created_at', [t, batchId, title, message, told, c.sub])).rows[0];
      await audit(db, t, c.sub, 'announcement.sent', { announcement_id: row.id, batch_id: batchId, recipients: told });
      if (channels && recipients.length) {
        const center = (await db.query('SELECT name, default_locale FROM tenants WHERE id=$1', [t])).rows[0];
        await enqueueEvent(db, { type: 'announcement.batch', tenantId: t, actorId: c.sub, payload: { tenant_id: t, batch_id: batchId, announcement_id: row.id, notice: { center_name: center?.name ?? '', locale: center?.default_locale ?? 'bn', batch_name: b.name, title, message, recipients, channels } } }, DB.schema);
      }
      return { ...row, delivered: channels !== null, batch_name: b.name };
    });
  }
}

/** A message from the center to everyone in one batch (students, guardians, teachers). */
@Controller()
export class AnnouncementsController {
  constructor(@Inject(AnnouncementsService) private svc: AnnouncementsService) {}
  @Get('batches/:id/announcements') @RequirePermission('academic.batch.read') list(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.list(u, id); }
  @Post('batches/:id/announcements') @HttpCode(201) @RequirePermission('academic.batch.update') send(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: AnnounceDto) { return this.svc.send(u, id, d); }
}
