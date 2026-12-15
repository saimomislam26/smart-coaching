// Message templates (M5): the owner rewrites the "Class cancelled" wording (with placeholders) in the editor; the next cancelled class uses it in the student's bell and the delivery log;
// reset brings the standard text back. (was: Delivery log (M5): after an announcement and a cancelled class the owner sees the attempts (test addresses = "Not sent", masked), filters them and sees counts.
// (was: Announcements (M5, task 5.8): the owner announces to a batch from Batches → ⋯ → Announce; an enrolled student gets it in the bell; history + audit line; with the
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




const kar = (await api('/teachers', { method: 'POST', body: { name: `Mr K ${sfx}`, subject_ids: [maths.id] } }, tk)).b;
const day = new Date(Date.now() + 2 * 86400_000 + 6 * 3600_000).toISOString().slice(0, 10);
const mkClass = async (h) => (await api('/sessions', { method: 'POST', body: { batch_id: b.id, date: day, start_time: `${h}:00`, end_time: `${h}:50`, teacher_id: kar.id } }, tk)).b;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const pg = await (await browser.newContext({ viewport: { width: 1300, height: 950 } })).newPage();
  await autoConfirm(pg);
  pg.on('pageerror', (e) => errors.push(e.message)); pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', phone); await pg.fill('#pw', OWN); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Message templates'); await pg.waitForURL('**/center/templates');
  await pg.waitForSelector('#tpl-list', { timeout: 15000 });
  await pg.click('#tpl-list [data-key="class.cancelled"]'); await pg.click('#tpl-lang-en');
  check('the standard wording is shown to start from, with a preview using sample values', (await pg.inputValue('#tpl-subject')).includes('{class}') && (await pg.locator('#tpl-prev-subject').innerText()).includes('Class 9 Maths'));
  check('Save is disabled until something is changed', await pg.locator('#tpl-save').isDisabled());
  await pg.fill('#tpl-headline', 'No class today');
  await pg.fill('#tpl-subject', 'OFF: ');
  await pg.click('#tpl-subject'); await pg.keyboard.press('End'); await pg.click('[data-var="class"]');
  check('clicking a placeholder inserts it where the cursor is', (await pg.inputValue('#tpl-subject')) === 'OFF: {class}');
  await pg.fill('#tpl-message', 'Hi {name}, {class} is off. {reason}');
  await pg.waitForFunction(() => document.querySelector('#tpl-preview')?.textContent?.includes('Hi Anika Rahman'), null, { timeout: 8000 }).catch(() => undefined);
  check('the live preview fills the placeholders', (await pg.locator('#tpl-preview').innerText()).includes('Hi Anika Rahman, Class 9 Maths is off.'));
  // an unknown placeholder is refused with a clear message
  await pg.fill('#tpl-message', 'Hi {bogus}'); await pg.click('#tpl-save');
  check('an unknown placeholder is refused', await pg.getByText(/only the listed placeholders|Please check the wording/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  await pg.fill('#tpl-message', 'Hi {name}, {class} is off. {reason}'); await pg.click('#tpl-save');
  check('saving works', await pg.getByText(/Saved\. New messages use this wording/).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  check('the list marks the template as customized in English', await pg.waitForFunction(() => document.querySelector('#tpl-list [data-key="class.cancelled"]')?.textContent?.includes('EN'), null, { timeout: 8000 }).then(() => true).catch(() => false));

  // the next cancelled class uses it
  const c1 = await mkClass('10'); await api(`/sessions/${c1.id}/cancel`, { method: 'POST', body: { reason: 'Holiday' } }, tk);
  let inbox = null;
  for (let i = 0; i < 40; i++) { inbox = (await api('/notify/notifications', {}, stuTok)).b; if (inbox?.data?.some((x) => x.kind === 'class.cancelled')) break; await sleep(750); }
  const m = inbox.data.find((x) => x.kind === 'class.cancelled');
  check('the student\'s bell shows the center\'s headline and message', m?.title === 'No class today' && m.body.startsWith('Hi Anika') && m.body.includes('is off. Holiday'), JSON.stringify(m));
  let dl = null;
  for (let i = 0; i < 20; i++) { dl = (await api('/notify/delivery-log?kind=class.', {}, tk)).b; if (dl?.data?.length) break; await sleep(750); }
  check('the delivery log carries the center\'s subject', dl?.data?.[0]?.subject?.startsWith('OFF: Evening'), JSON.stringify(dl?.data?.[0]));

  // Bangla is separate: still the standard text
  await pg.click('#tpl-lang-bn');
  check('Bangla has no saved wording: it shows the standard Bangla text', await pg.waitForFunction(() => document.querySelector('#tpl-headline')?.value?.includes('ক্লাস'), null, { timeout: 8000 }).then(() => true).catch(() => false));
  await pg.click('#tpl-lang-en');
  await pg.click('#tpl-reset');
  check('reset brings the standard wording back', await pg.getByText('Back to the standard wording.').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false) && await pg.waitForFunction(() => document.querySelector('#tpl-headline')?.value?.includes('cancelled'), null, { timeout: 8000 }).then(() => true).catch(() => false));
  const c2 = await mkClass('12'); await api(`/sessions/${c2.id}/cancel`, { method: 'POST', body: { reason: 'Again' } }, tk);
  let again = null;
  for (let i = 0; i < 40; i++) { again = (await api('/notify/notifications', {}, stuTok)).b; if (again?.data?.filter((x) => x.kind === 'class.cancelled').length >= 2) break; await sleep(750); }
  check('after the reset new messages use the standard text', again.data.filter((x) => x.kind === 'class.cancelled')[0].title === 'A class has been cancelled');
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(300);
  check('on a phone nothing scrolls sideways', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
