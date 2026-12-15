import type { HandlerRegistration } from '../lib';

/**
 * Core → Auth: a guardian was linked to / unlinked from a student. Keeps the `guardian_links` projection (which feeds
 * `linked_student_ids` in the access token) up to date. Events can arrive out of order, so a change only applies when it is
 * newer than what the row already holds. An unlink also signs the guardian out of every device, so a token that still lists
 * the child stops working at once (the next sign-in has the new list).
 */
export const linkHandlers: HandlerRegistration[] = [{
  pattern: 'guardian.link.changed',
  handler: async (evt, db) => {
    const p = evt.payload as { guardian_user_id?: string | null; student_id: string; linked: boolean };
    if (!p.guardian_user_id || !evt.tenant_id) return;               // guardian has no login yet: nothing to project
    const user = (await db.query('SELECT 1 FROM users WHERE id=$1 AND tenant_id=$2', [p.guardian_user_id, evt.tenant_id])).rowCount;
    if (!user) return;
    const r = await db.query(
      `INSERT INTO guardian_links(tenant_id, guardian_user_id, student_id, active, updated_at) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (tenant_id, guardian_user_id, student_id)
       DO UPDATE SET active=EXCLUDED.active, updated_at=EXCLUDED.updated_at WHERE guardian_links.updated_at < EXCLUDED.updated_at`,
      [evt.tenant_id, p.guardian_user_id, p.student_id, p.linked, evt.occurred_at],
    );
    if (!p.linked && r.rowCount) {
      await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='LINKS_CHANGED' WHERE user_id=$1 AND revoked_at IS NULL`, [p.guardian_user_id]);
    }
  },
}];
