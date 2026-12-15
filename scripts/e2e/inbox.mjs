// Inbox / bell (M5, task 5.6): a student with a login is told in the app when a class is cancelled; the bell shows the count, lists it, and "mark all as read" clears it; owner and other users never see it.
// Throw-away "E2E People …" center (removed by cleanup.sh). Needs docker (invite code) and playwright-core. See README.md.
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

// ---------------- setup
const WEBu = WEB;
const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } })).b;
await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat);
const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
const maths = (await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk)).b; const cls = (await api('/classes', { method: 'POST', body: { name: `Class 9 ${sfx}` } }, tk)).b;
const karim = (await api('/teachers', { method: 'POST', body: { name: `Mr Karim ${sfx}`, email: `akarim${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
const b = (await api('/batches', { method: 'POST', body: { name: `Evening ${sfx}`, code: `EVE-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 30, subject_ids: [maths.id] } }, tk)).b; await api(`/batches/${b.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);
const kid = (await api('/students', { method: 'POST', body: { name: `Anika ${sfx}`, class_id: cls.id, email: kidMail } }, tk)).b;
const en = (await api('/enrollments', { method: 'POST', body: { student_id: kid.id, batch_id: b.id } }, tk)).b; await api(`/enrollments/${en.id}/approve`, { method: 'POST', body: {} }, tk);
const since = new Date(Date.now() - 1000).toISOString();
check('the student is invited', (await api(`/students/${kid.id}/invite`, { method: 'POST', body: {} }, tk)).s === 200);
const code = await codeSince(since);
check('the student sets a password', (await api('/auth/invite/accept', { method: 'POST', body: { identifier: kidMail, otp: code, password: STU, tenant_slug: reg.tenant.slug } })).s === 204);
const stuTok = (await api('/auth/login', { method: 'POST', body: { identifier: kidMail, password: STU } })).b.access_token;
check('a new student has an empty inbox', (await api('/notify/notifications/unread-count', {}, stuTok)).b.unread === 0);

// two classes tomorrow: one is cancelled (everyone enrolled is told), one is moved
const mk = async (start, end) => (await api('/sessions', { method: 'POST', body: { batch_id: b.id, date: tomorrow, start_time: start, end_time: end, teacher_id: karim.id } }, tk)).b;
const c1 = await mk('10:00', '11:00');
check('cancelling a class works', (await api(`/sessions/${c1.id}/cancel`, { method: 'POST', body: { reason: 'Holiday of the teacher' } }, tk)).s === 200);
let list = null;
for (let i = 0; i < 40; i++) { list = (await api('/notify/notifications', {}, stuTok)).b; if (list?.data?.length) break; await sleep(750); }
check('the student gets an inbox message about the cancelled class', list?.data?.length === 1 && list.unread === 1 && /cancel/i.test(list.data[0].title + list.data[0].body) && list.data[0].kind === 'class.cancelled', JSON.stringify(list));
const owner = (await api('/notify/notifications/unread-count', {}, tk)).b;
check('the owner has their own (empty) inbox, not the student\'s', owner.unread === 0);
check('another user cannot read the student\'s message', (await api(`/notify/notifications/${list.data[0].id}/read`, { method: 'POST', body: {} }, tk)).s === 404);

// ---------------- the student's portal: bell
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } }); const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pg.goto(`${WEB}/login`); await pg.fill('#id', kidMail); await pg.fill('#pw', STU); await pg.click('button[type=submit]'); await pg.waitForURL('**/student', { timeout: 20000 });
  await pg.waitForSelector('#bell-count', { timeout: 15000 });
  check('the bell shows 1 unread', (await pg.locator('#bell-count').innerText()).trim() === '1');
  await pg.click('#bell');
  check('the panel lists the cancelled class', await pg.locator('#bell-panel').getByText(/cancel/i).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  await pg.click('#bell-readall');
  await pg.waitForSelector('#bell-count', { state: 'detached', timeout: 10000 }).catch(() => undefined);
  check('"mark all as read" clears the badge', (await pg.locator('#bell-count').count()) === 0 && (await api('/notify/notifications/unread-count', {}, stuTok)).b.unread === 0);
  check('no browser errors', errors.length === 0, errors.join(' | '));
  // the admin panel shows a bell for the owner too
  const ap = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
  await ap.goto(`${ADMIN}/login`); await ap.fill('#id', phone); await ap.fill('#pw', OWN); await ap.click('button[type=submit]'); await ap.waitForURL('**/center', { timeout: 20000 });
  await ap.click('#bell'); check('the admin panel has a bell with an empty state', await ap.locator('#bell-panel').getByText('Nothing new yet.').waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
