// Audit log (M5, task 5.7): the owner approves / rejects enrollments and exports students; the audit page shows who did what, filters, shows before/after, exports CSV.
// Throw-away "E2E People …" center (removed by cleanup.sh). Needs playwright-core. See README.md.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p, o = {}, t) => {
  for (let i = 0; i < 20; i++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429) { await sleep(5000); continue; }
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('rate limited');
};
const startedAt = new Date(Date.now() - 2000).toISOString();
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`; const OWN = 'Owner12345x', STU = 'Student12345x';
const kidMail = `kid${sfx}@example.test`;
const mumMail = `mum${sfx}@example.test`;
// local (Asia/Dhaka) calendar dates
const dhaka = (d = new Date()) => new Date(d.getTime() + 6 * 3600_000);
const iso = (d) => d.toISOString().slice(0, 10);
const tomorrow = iso(new Date(dhaka().getTime() + 86400_000)); const tomorrowWd = new Date(`${tomorrow}T00:00:00Z`).getUTCDay();
async function codeSince(since) {
  for (let i = 0; i < 40; i++) {
    const out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'email.skipped_reserved_address' || true`, { encoding: 'utf8' });
    for (const l of out.split('\n').filter(Boolean).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m) return m[1]; }
    await sleep(750);
  }
  return null;
}

// ---------------- setup: a center where the owner approves an enrollment, rejects another, changes a setting and exports students
const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } })).b;
await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat);
const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
const maths = (await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk)).b; const cls = (await api('/classes', { method: 'POST', body: { name: `Class 9 ${sfx}` } }, tk)).b;
const b = (await api('/batches', { method: 'POST', body: { name: `Evening ${sfx}`, code: `EVE-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 30, subject_ids: [maths.id] } }, tk)).b; await api(`/batches/${b.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);
const mk = async (n) => { const s = (await api('/students', { method: 'POST', body: { name: `${n} ${sfx}`, class_id: cls.id } }, tk)).b; return (await api('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: b.id } }, tk)).b; };
const e1 = await mk('Anika'); const e2 = await mk('Babul');
await api(`/enrollments/${e1.id}/approve`, { method: 'POST', body: {} }, tk); await api(`/enrollments/${e2.id}/reject`, { method: 'POST', body: { note: 'No seat' } }, tk);
await api('/students/export', {}, tk);
const api_log = (await api('/audit-log?limit=50', {}, tk)).b;
check('the API lists approve, reject and export lines', ['enrollment.approved', 'enrollment.rejected', 'students.export'].every((a) => api_log.data.some((x) => x.action === a)), JSON.stringify(api_log.data?.map((x) => x.action)));
// a teacher login cannot open the trail
const teacher = (await api('/teachers', { method: 'POST', body: { name: `Mr K ${sfx}`, email: `k${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
check('a user without the audit permission gets 403', (await api('/audit-log', {}, (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token)).s === 403);

// lines that come from Auth (sign-ins, role and user changes) arrive a moment later through events
const role = await api('/auth/roles', { method: 'POST', body: { name: `Helper ${sfx}`, permission_keys: ['academic.batch.read'] } }, tk);
const me = (await api('/auth/users?limit=50', {}, tk)).b.data.find((u) => u.display_name === 'Owner');
const lines = async (pre, want) => { for (let i = 0; i < 20; i++) { const d = (await api(`/audit-log?action=${pre}&limit=50`, {}, tk)).b.data; if (d.length >= want) return d; await sleep(750); } return (await api(`/audit-log?action=${pre}&limit=50`, {}, tk)).b.data; };
check('the owner\'s sign-in is in the log', (await lines('auth.', 1)).some((x) => x.action === 'auth.login' && x.actor_id === me?.id), role.s + ' ' + me?.id);
check('a new role is in the log with its permissions', (await lines('users.', 1)).some((x) => x.action === 'users.role.created' && x.detail.permissions?.includes('academic.batch.read')));
await api(`/auth/roles/${role.b.id}`, { method: 'PATCH', body: { permission_keys: ['academic.batch.read', 'academic.class.read'] } }, tk);
const upd = (await lines('users.role.updated', 1))[0];
check('a changed role shows before and after', !!upd && upd.detail.before.permissions.length === 1 && upd.detail.after.permissions.length === 2, JSON.stringify(upd?.detail));
check('a failed sign-in is in the log too', await (async () => { await api('/auth/login', { method: 'POST', body: { identifier: phone, password: 'wrong-password-1' } }); return (await lines('auth.login_failed', 1)).length >= 1; })());

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const pg = await (await browser.newContext({ viewport: { width: 1300, height: 950 }, acceptDownloads: true })).newPage();
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', phone); await pg.fill('#pw', OWN); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Audit log'); await pg.waitForURL('**/center/audit');
  await pg.waitForSelector('#audit-list', { timeout: 15000 });
  const t = await pg.locator('#audit-list').innerText();
  check('the log shows who (the owner by name) and what, in plain words', t.includes('Owner') && t.includes('Approved an enrollment') && t.includes('Rejected an enrollment') && t.includes('Exported students'), t.slice(0, 300));
  check('the summary shows the status change and the note', t.includes('requested → approved') && t.includes('No seat'));
  await pg.locator('#audit-list li[data-action="enrollment.approved"]').getByText('Show details').click();
  check('details show before and after', (await pg.locator('#audit-list pre').first().innerText()).includes('"after"'));
  await pg.selectOption('#audit-group', 'users'); await pg.waitForFunction(() => document.querySelector('#audit-list li[data-action="users.role.created"]'), null, { timeout: 10000 }).catch(() => undefined);
  const u = await pg.locator('#audit-list').innerText();
  check('"Users and roles" shows the role lines in words', u.includes('Created a role') && u.includes('Changed a role') && !u.includes('Approved an enrollment'), u.slice(0, 200));
  await pg.selectOption('#audit-group', 'auth'); await pg.waitForFunction(() => document.querySelector('#audit-list li[data-action="auth.login"]'), null, { timeout: 10000 }).catch(() => undefined);
  const a = await pg.locator('#audit-list').innerText();
  check('"Sign-ins" shows sign-ins and the failed attempt', a.includes('Signed in') && a.includes('Failed sign-in attempt'), a.slice(0, 200));
  await pg.selectOption('#audit-group', '');
  await pg.selectOption('#audit-group', 'enrollment');
  await pg.waitForFunction(() => !document.querySelector('#audit-list li[data-action="students.export"]'), null, { timeout: 10000 }).catch(() => undefined);
  const f = await pg.locator('#audit-list').innerText();
  check('filtering by Enrollments hides the export line', f.includes('enrollment') || f.includes('Approved') ? !f.includes('Exported students') : false, f.slice(0, 200));
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }), pg.click('#audit-export')]);
  const body = (await import('node:fs')).readFileSync(await dl.path(), 'utf8');
  check('the CSV downloads with the enrollment lines', dl.suggestedFilename() === 'audit-log.csv' && body.includes('enrollment.approved') && !body.includes('students.export,'), dl.suggestedFilename());
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(300);
  check('on a phone nothing scrolls sideways', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
