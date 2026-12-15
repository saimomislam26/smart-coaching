import type { PoolClient } from 'pg';
import { AppError } from '../lib';
import { templateOf } from './templates';

/** Additive and idempotent: existing items (same name) are kept. Runs in the caller's tenant transaction (also used at registration). */
export async function importTemplate(db: PoolClient, t: string, code: string) {
  const tpl = templateOf(code);
  if (!tpl) throw new AppError('UNKNOWN_TEMPLATE', 404, `Unknown template: ${code}`);
  const out = { levels: { created: 0, skipped: 0 }, classes: { created: 0, skipped: 0 }, groups: { created: 0, skipped: 0 }, subjects: { created: 0, skipped: 0 }, class_subjects: { created: 0, skipped: 0 } };
  const ensure = async (table: string, kind: keyof typeof out, name: string, extra: Record<string, unknown> = {}, where = ''): Promise<string> => {
    const found = (await db.query(`SELECT id FROM ${table} WHERE lower(name)=lower($1) AND deleted_at IS NULL ${where}`, [name])).rows[0];
    if (found) { out[kind].skipped++; return found.id; }
    const keys = Object.keys(extra);
    const id = (await db.query(`INSERT INTO ${table}(tenant_id,name${keys.map((k) => ',' + k).join('')}) VALUES ($1,$2${keys.map((_, i) => `,$${i + 3}`).join('')}) RETURNING id`, [t, name, ...keys.map((k) => extra[k])])).rows[0].id;
    out[kind].created++;
    return id;
  };
  const levels = new Map<string, string>(); const groups = new Map<string, string>(); const subjects = new Map<string, string>(); const classes = new Map<string, string>();
  for (const [i, n] of tpl.levels.entries()) levels.set(n, await ensure('education_levels', 'levels', n, { sort_order: i + 1 }));
  for (const n of tpl.groups) groups.set(n, await ensure('groups', 'groups', n));
  for (const n of tpl.subjects) subjects.set(n, await ensure('subjects', 'subjects', n));
  for (const cl of tpl.classes) classes.set(cl.name, await ensure('classes', 'classes', cl.name, { level_id: levels.get(cl.level), code: cl.code, sort_order: cl.sort }, `AND medium IS NULL`));
  for (const [cls, list] of Object.entries(tpl.classSubjects)) {
    for (const it of list) {
      const r = await db.query('INSERT INTO class_subjects(tenant_id,class_id,subject_id,group_id) VALUES ($1,$2,$3,$4) ON CONFLICT (class_id, subject_id) DO NOTHING', [t, classes.get(cls), subjects.get(it.subject), it.group ? groups.get(it.group) : null]);
      out.class_subjects[r.rowCount ? 'created' : 'skipped']++;
    }
  }
  return { template: tpl.code, ...out };
}
