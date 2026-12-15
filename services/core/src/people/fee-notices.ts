import type { HandlerRegistration } from '../lib';
import { enqueueEvent } from '../lib';
import { DB } from '../db-schema';
import { noticeChannels } from '../tenant/notify-prefs';

const KINDS: Record<string, string> = { 'fees.invoiced': 'invoiced', 'fees.paid': 'paid', 'fees.rejected': 'rejected', 'fees.reversed': 'reversed', 'fees.overdue': 'overdue' };

/**
 * Billing → Core: something happened to a student's money. Core knows who the student and guardians are and how the center wants them
 * told (Settings → Notifications → fee messages), adds that, and hands the notice to Notify.
 */
export const feeNoticeHandlers: HandlerRegistration[] = Object.keys(KINDS).map((type) => ({
  pattern: type,
  handler: async (evt, db) => {
    const p = evt.payload as { student_id?: string } & Record<string, unknown>;
    if (!evt.tenant_id || !p?.student_id) return;
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [evt.tenant_id]);
    const channels = await noticeChannels(db, 'fee_reminders');
    if (!channels) return;
    const rows = (await db.query(
      `SELECT lower(coalesce(email, user_id::text)) AS key, email, name, role, student_name, user_id FROM (
         SELECT g.email, g.name, 'guardian' AS role, st.name AS student_name, g.user_id FROM students st JOIN student_guardians sg ON sg.student_id=st.id JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL WHERE st.id=$1 AND st.deleted_at IS NULL AND (g.email IS NOT NULL OR g.user_id IS NOT NULL)
         UNION ALL SELECT st.email, st.name, 'student', st.name, st.user_id FROM students st WHERE st.id=$1 AND st.deleted_at IS NULL AND (st.email IS NOT NULL OR st.user_id IS NOT NULL)) q ORDER BY key, role DESC`, [p.student_id])).rows;
    const seen = new Set<string>();
    const recipients = rows.filter((r) => !seen.has(r.key) && !!seen.add(r.key)).map((r) => ({ email: r.email, name: r.name, role: r.role, user_id: r.user_id ?? null }));
    if (!recipients.length) return;
    const center = (await db.query('SELECT name, default_locale FROM tenants WHERE id=$1', [evt.tenant_id])).rows[0];
    await enqueueEvent(db, { type: 'fees.notice', tenantId: evt.tenant_id, payload: { tenant_id: evt.tenant_id, notice: { ...p, kind: KINDS[type], center_name: center?.name ?? '', locale: center?.default_locale ?? 'bn', student_name: rows[0].student_name, recipients, channels } } }, DB.schema);
  },
}));
