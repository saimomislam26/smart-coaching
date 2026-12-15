// Delivery log (M5): after an announcement and a cancelled class the owner sees the attempts (test addresses = "Not sent", masked), filters them and sees counts.
// (was: Announcements (M5, task 5.8): the owner announces to a batch from Batches → ⋯ → Announce; an enrolled student gets it in the bell; history + audit line; with the
// "announcements" choice switched off in Settings nobody is told. Throw-away "E2E People …" center (removed by cleanup.sh). Needs docker (invite code), playwright-core.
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



// an announcement and a cancelled class produce emails to the student (a test address, so they show as "Not sent")
await api(`/batches/${b.id}/announcements`, { method: 'POST', body: { title: 'Exam on Friday', message: 'Bring your calculator.' } }, tk);
const sessionDay = new Date(Date.now() + 2 * 86400_000 + 6 * 3600_000).toISOString().slice(0, 10);
const kar = (await api('/teachers', { method: 'POST', body: { name: `Mr K ${sfx}`, subject_ids: [maths.id] } }, tk)).b;
const sess = (await api('/sessions', { method: 'POST', body: { batch_id: b.id, date: sessionDay, start_time: '10:00', end_time: '11:00', teacher_id: kar.id } }, tk)).b;
await api(`/sessions/${sess.id}/cancel`, { method: 'POST', body: { reason: 'Holiday' } }, tk);
let dl = null;
for (let i = 0; i < 40; i++) { dl = (await api('/notify/delivery-log', {}, tk)).b; if ((dl?.meta?.total ?? 0) >= 2) break; await sleep(750); }
check('the API lists the attempts with counts', dl?.meta?.total >= 2 && dl.counts.skipped >= 2, JSON.stringify(dl?.counts));
check('addresses are masked and no email body is stored', !JSON.stringify(dl).includes(kidMail) && dl.data.every((x) => x.recipient.includes('***')) && dl.data.every((x) => !('message' in x)));
check('a platform admin (no center) cannot read a center log', (await api('/notify/delivery-log', {}, plat)).s === 403);
check('a bad status is refused', (await api('/notify/delivery-log?status=nope', {}, tk)).s === 422);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const pg = await (await browser.newContext({ viewport: { width: 1300, height: 950 } })).newPage();
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', phone); await pg.fill('#pw', OWN); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Delivery log'); await pg.waitForURL('**/center/deliveries');
  await pg.waitForSelector('#dlog-list', { timeout: 15000 });
  const t = await pg.locator('#dlog-list').innerText();
  check('the page lists the subjects with "Not sent" and a plain reason', t.includes('Exam on Friday') && t.includes('Not sent') && t.includes('Test address'), t.slice(0, 300));
  check('the recipient is masked on screen', t.includes('***') && !t.includes(kidMail));
  check('the tile shows the "Not sent" count', Number((await pg.locator('#dlog-tile-skipped span').first().innerText()).trim()) >= 2);
  await pg.selectOption('#dlog-kind', 'announcement');
  await pg.waitForFunction(() => !document.querySelector('#dlog-list')?.textContent?.includes('Class cancelled'), null, { timeout: 10000 }).catch(() => undefined);
  const f = await pg.locator('#dlog-list').innerText();
  check('filtering by Announcements hides the class notice', f.includes('Exam on Friday') && !/Class cancelled/i.test(f), f.slice(0, 200));
  await pg.click('#dlog-tile-failed');
  check('the Failed tile filters to an empty list (nothing failed)', await pg.locator('#dlog-empty').waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(300);
  check('on a phone nothing scrolls sideways', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
