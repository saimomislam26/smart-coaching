import type { Pool } from 'pg';
import type { AppLogger } from '../lib';
import type { IdentityService } from './identity.service';
import { systemQuery, withSystem } from '../db-schema';

/** Dev/first-run convenience: creates the first platform super admin from env if none exists. */
export async function ensurePlatformAdmin(pool: Pool, svc: IdentityService, log: AppLogger, env = process.env) {
  const email = env.SEED_PLATFORM_ADMIN_EMAIL;
  const password = env.SEED_PLATFORM_ADMIN_PASSWORD;
  if (!email || !password) return;
  const exists = await systemQuery(pool, `SELECT 1 FROM users WHERE user_type='platform' AND deleted_at IS NULL LIMIT 1`);
  if (exists.rowCount) return;
  await withSystem(pool, (db) => svc.createUser(db, { tenant_id: null, user_type: 'platform', display_name: 'Platform Admin', email, password, roleKeys: ['super_admin'] }));
  log.info({ event: 'platform_admin.created' }, 'first platform admin created from env');
}

const DEMO_TENANT = '11111111-1111-4111-8111-000000000001';
const DEMO_STUDENT = '11111111-1111-4111-8111-0000000000a1';

/** Dev only (SEED_DEMO_DATA=true): one demo center with an owner, teacher, student and a guardian linked to that student. */
export async function ensureDemoData(pool: Pool, svc: IdentityService, log: AppLogger, env = process.env) {
  if (env.SEED_DEMO_DATA !== 'true') return;
  if ((await systemQuery(pool, 'SELECT 1 FROM tenant_status WHERE tenant_id=$1', [DEMO_TENANT])).rowCount) return;
  const pw = 'Demo12345';
  await withSystem(pool, async (db) => {
    await db.query(`INSERT INTO tenant_status(tenant_id,slug,status) VALUES ($1,'demo-center','active')`, [DEMO_TENANT]);
    await svc.createUser(db, { tenant_id: DEMO_TENANT, user_type: 'staff', display_name: 'Demo Owner', phone: '01700000001', email: 'owner@demo.local', password: pw, roleKeys: ['owner'] });
    await svc.createUser(db, { tenant_id: DEMO_TENANT, user_type: 'teacher', display_name: 'Demo Teacher', phone: '01700000002', password: pw, roleKeys: ['teacher'] });
    await svc.createUser(db, { tenant_id: DEMO_TENANT, user_type: 'student', display_name: 'Demo Student', phone: '01700000003', password: pw, roleKeys: ['student'], profile_ref_id: DEMO_STUDENT });
    const g = await svc.createUser(db, { tenant_id: DEMO_TENANT, user_type: 'guardian', display_name: 'Demo Guardian', phone: '01700000004', password: pw, roleKeys: ['guardian'] });
    await db.query('INSERT INTO guardian_links(tenant_id,guardian_user_id,student_id) VALUES ($1,$2,$3)', [DEMO_TENANT, g.id, DEMO_STUDENT]);
  });
  log.info({ event: 'demo_data.created' }, 'demo center created (dev only)');
}
