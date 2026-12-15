import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { JwtClaims, keysetPage, keysetWhere, notFound, paged, parseKeyset, parsePage } from '../lib';
import { withClaims } from '../db-schema';
import { PG_POOL } from '../identity/identity.service';
import { tenantOf } from './admin.service';

const SESSION_COLS = 's.id, s.user_id, s.device_name, s.ip, s.created_at, s.last_used_at, s.expires_at';
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** How many of a person's latest sessions (devices) are listed. */
const SHOWN_SESSIONS = 3;

@Injectable()
export class SessionsService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}
  private q(c: JwtClaims, sql: string, params?: unknown[]) { return withClaims(this.pool, c, (db) => db.query(sql, params)); }

  async mine(c: JwtClaims) {
    const { rows } = await this.q(c, 
      `SELECT ${SESSION_COLS} FROM sessions s WHERE s.user_id=$1 AND s.revoked_at IS NULL AND s.expires_at > now() ORDER BY (s.id = $2) DESC, s.last_used_at DESC NULLS LAST, s.id LIMIT ${SHOWN_SESSIONS}`,   // only the latest few devices are shown; this device is always one of them
      [c.sub, c.sid ?? null],
    );
    return { data: rows.map((r) => ({ ...r, current: r.id === c.sid })) };
  }

  async revokeMine(c: JwtClaims, id: string) {
    if (!isUuid(id)) throw notFound('Session');
    const r = await this.q(c, `UPDATE sessions SET revoked_at=now(), revoked_reason='device_revoked' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, [id, c.sub]);
    if (!r.rowCount) throw notFound('Session');
  }

  async myHistory(c: JwtClaims) {
    const { rows } = await this.q(c, 
      `SELECT id, success, failure_reason, ip, user_agent, created_at FROM login_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`,
      [c.sub],
    );
    return { data: rows };
  }

  // ---- tenant-wide (users.audit.read) ----
  async tenantHistory(c: JwtClaims, q: Record<string, string | undefined>) {
    const t = tenantOf(c);
    const p = parsePage(q);
    const where = ['tenant_id = $1'];
    const args: unknown[] = [t];
    if (q.user_id && isUuid(q.user_id)) { args.push(q.user_id); where.push(`user_id = $${args.length}`); }
    if (q.success === 'true' || q.success === 'false') { args.push(q.success === 'true'); where.push(`success = $${args.length}`); }
    if (q.paging === 'cursor') {              // newest → oldest "after this row": no total, any depth
      const k = parseKeyset(q, 100); const w2 = [...where]; const a2 = [...args]; const order = keysetWhere(k, a2, w2);
      const { rows } = await this.q(c, `SELECT id, user_id, identifier, success, failure_reason, ip, user_agent, created_at, created_at::text AS _ts FROM login_history WHERE ${w2.join(' AND ')} ${order}`, a2);
      return keysetPage(rows, k);
    }
    const total = (await this.q(c, `SELECT count(*)::int n FROM (SELECT 1 FROM login_history WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
    const { rows } = await this.q(c, 
      `SELECT id, user_id, identifier, success, failure_reason, ip, user_agent, created_at FROM login_history WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${p.limit} OFFSET ${p.offset}`,
      args,
    );
    return paged(rows, total, p);
  }

  async tenantSessions(c: JwtClaims, q: Record<string, string | undefined>) {
    const t = tenantOf(c);
    const p = parsePage(q);
    // each person's latest few sessions only
    const base = `FROM (SELECT s.*, row_number() OVER (PARTITION BY s.user_id ORDER BY s.last_used_at DESC NULLS LAST, s.id) AS rn FROM sessions s WHERE s.tenant_id=$1 AND s.revoked_at IS NULL AND s.expires_at > now()) s JOIN users u ON u.id=s.user_id WHERE s.rn <= ${SHOWN_SESSIONS}`;
    const total = (await this.q(c, `SELECT count(*)::int n FROM (SELECT 1 ${base} LIMIT 10001) c`, [t])).rows[0].n;
    const { rows } = await this.q(c, `SELECT ${SESSION_COLS}, u.display_name ${base} ORDER BY s.last_used_at DESC NULLS LAST, s.id LIMIT ${p.limit} OFFSET ${p.offset}`, [t]);
    return paged(rows, total, p);
  }

  async revokeInTenant(c: JwtClaims, id: string) {
    const t = tenantOf(c);
    if (!isUuid(id)) throw notFound('Session');
    const r = await this.q(c, `UPDATE sessions SET revoked_at=now(), revoked_reason='admin_revoked' WHERE id=$1 AND tenant_id=$2 AND revoked_at IS NULL`, [id, t]);
    if (!r.rowCount) throw notFound('Session');
  }
}
