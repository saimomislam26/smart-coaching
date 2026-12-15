// Announcements (M5, task 5.8): the owner announces to a batch from Batches → ⋯ → Announce; an enrolled student gets it in the bell; history + audit line; with the
// "announcements" choice switched off in Settings nobody is told. Throw-away "E2E People …" center (removed by cleanup.sh). Needs docker (invite code), playwright-core.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
// the app asks in its own box (components/ui/dialog.tsx): answer it like a person would, whenever it appears
const autoConfirm = (p) => p.addInitScript(() => {
  new MutationObserver(() => {
    const d = document.querySelector('dialog[open]:not([data-auto])');
    if (!d) return;
    d.setAttribute('data-auto', '1');
    setTimeout(() => d.querySelector('[data-dialog="confirm"]')?.click(), 50);
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
});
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


const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const pg = await (await browser.newContext({ viewport: { width: 1300, height: 950 } })).newPage();
  await autoConfirm(pg);
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', phone); await pg.fill('#pw', OWN); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Batches'); await pg.waitForURL('**/center/batches');
  const row = pg.locator('tr', { hasText: `Evening ${sfx}` }); await row.waitFor({ timeout: 15000 });
  await row.locator('summary').click(); await row.getByRole('button', { name: 'Announce' }).click();
  await pg.fill('#ann-title', 'Exam on Friday'); await pg.fill('#ann-message', 'Bring your calculator.\nStart at 10.');
  await pg.click('#ann-send');
  check('the owner sees how many people were told', await pg.getByText(/Announcement sent to \d+ people/).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  check('it appears in the history', await pg.locator('#ann-history').getByText('Exam on Friday').waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  let inbox = null;
  for (let i = 0; i < 40; i++) { inbox = (await api('/notify/notifications', {}, stuTok)).b; if (inbox?.data?.some((x) => x.kind === 'announcement.batch')) break; await sleep(750); }
  const m = inbox?.data?.find((x) => x.kind === 'announcement.batch');
  check('the enrolled student gets it in the bell', !!m && m.title === 'Exam on Friday' && m.body.includes('Bring your calculator.'), JSON.stringify(inbox));
  const log = (await api('/audit-log?action=announcement.', {}, tk)).b;
  check('the audit log has the announcement', log.data?.length === 1 && log.data[0].detail.recipients >= 1);

  // the owner switches announcements off in Settings: the text is saved, nobody is told
  const prefs = { sms: true, email: true, in_app: true, class_changes: true, announcements: false, absence_alerts: true, fee_reminders: true };
  check('settings accept the new notification choices', (await api('/settings/notifications.preferences', { method: 'PUT', body: { value: prefs } }, tk)).s === 200);
  await pg.fill('#ann-title', 'Quiet one'); await pg.fill('#ann-message', 'Nobody hears this'); await pg.click('#ann-send');
  check('with announcements off the owner is told nobody was notified', await pg.getByText(/nobody was told/).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  await sleep(1500);
  check('and the student got nothing new', ((await api('/notify/notifications', {}, stuTok)).b.data.filter((x) => x.kind === 'announcement.batch')).length === 1);
  // the Settings screen lists the new choices
  await pg.click('nav >> text=Settings'); await pg.waitForURL('**/center/settings');
  check('the Settings page shows the new choices in plain words', await pg.getByText('Show notices in the app (bell)').first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
