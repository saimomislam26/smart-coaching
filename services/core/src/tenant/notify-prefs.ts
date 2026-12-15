import type { PoolClient } from 'pg';

export type PrefKind = 'class_changes' | 'announcements' | 'absence_alerts' | 'fee_reminders';
export interface Channels { email: boolean; in_app: boolean }

/**
 * The center's notification choices (Settings → Notifications). Returns where a notice of this kind may go, or null when the kind is switched off
 * or both channels are off. Everything defaults to on.
 */
export async function noticeChannels(db: PoolClient, kind: PrefKind): Promise<Channels | null> {
  const p = (await db.query("SELECT value FROM tenant_settings WHERE key='notifications.preferences'")).rows[0]?.value ?? {};
  if (p[kind] === false) return null;
  const ch = { email: p.email !== false, in_app: p.in_app !== false };
  return ch.email || ch.in_app ? ch : null;
}
