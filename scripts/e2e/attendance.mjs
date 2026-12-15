// Attendance through the whole stack and both frontends (M4, slice 2): QR card scan (present, "already marked", unknown card) → the sheet in the Schedule panel (mark, "everyone else
// present", save) → a locked old class: a correction is asked and approved → report + CSV + ID card → teacher day sheet → absence emails → the student's portal shows percentage and history.
// Throw-away "E2E People …" center (removed by cleanup.sh). Needs docker (invite codes, emails) and playwright-core. See README.md.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A PickSelect (teacher / batch drop-down) loads only the first 20 names: type the name in its search box, then choose it.
const pickOpt = async (sel, label) => { await sel.locator('xpath=preceding-sibling::input').fill(label.slice(0, 14)); const o = sel.locator('option', { hasText: label }).first(); await o.waitFor({ state: 'attached', timeout: 10000 }); await sel.selectOption(await o.getAttribute('value')); };   // (batch options read "Name (CODE)", so choose by value)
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

// ---------------- setup through the API
const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } })).b;
await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat);
const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
const maths = (await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk)).b; const cls = (await api('/classes', { method: 'POST', body: { name: `Class 9 ${sfx}` } }, tk)).b;
const karim = (await api('/teachers', { method: 'POST', body: { name: `Mr Karim ${sfx}`, email: `akarim${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
const b = (await api('/batches', { method: 'POST', body: { name: `Evening ${sfx}`, code: `EVE-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 30, subject_ids: [maths.id] } }, tk)).b; await api(`/batches/${b.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);
const mkKid = async (name, extra = {}) => { const s = (await api('/students', { method: 'POST', body: { name: `${name} ${sfx}`, class_id: cls.id, ...extra } }, tk)).b; const e = (await api('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: b.id } }, tk)).b; await api(`/enrollments/${e.id}/approve`, { method: 'POST', body: {} }, tk); return s; };
const kid = await mkKid('Anika', { email: kidMail, guardian: { name: 'Mrs Anika', email: mumMail } }); const kidB = await mkKid('Babul'); const kidC = await mkKid('Chitra');
check('a center with a batch, a teacher and three enrolled students', !!b.id && !!karim.id && !!kid.id && !!kidB.id && !!kidC.id);

// a class that is on right now (Asia/Dhaka clock) and one that was 4 days ago (outside the editing window)
const hhmm = (ms) => dhaka(new Date(ms)).toISOString().slice(11, 16);
const nowClass = await api('/sessions', { method: 'POST', body: { batch_id: b.id, date: iso(dhaka(new Date(Date.now() - 5 * 60_000))), start_time: hhmm(Date.now() - 5 * 60_000), end_time: hhmm(Date.now() + 55 * 60_000), teacher_id: karim.id } }, tk);
const oldDay = iso(new Date(dhaka().getTime() - 4 * 86400_000));
const oldClass = await api('/sessions', { method: 'POST', body: { batch_id: b.id, date: oldDay, start_time: '10:00', end_time: '11:00', teacher_id: karim.id } }, tk);
check('a class on now and one from four days ago exist', nowClass.s === 201 && oldClass.s === 201, JSON.stringify([nowClass.b, oldClass.b]));

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
const mkPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); }); return p; };
const has = (pg, t, ms = 10000) => pg.getByText(t, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
const signIn = async (pg, base, id, pw, url) => { await pg.goto(`${base}/login`); await pg.fill('#id', id); await pg.fill('#pw', pw); await pg.click('button[type=submit]'); await pg.waitForURL(url, { timeout: 20000 }); await pg.waitForSelector('nav a, h1'); };

try {
  const pg = await mkPage();
  await signIn(pg, ADMIN, phone, OWN, '**/center');
  const cardOf = async (s) => (await api(`/students/${s.id}/id-card`, {}, tk)).b;

  // ---------------- scan Chitra's card
  await pg.click('nav >> text=Attendance'); await pg.waitForURL('**/center/attendance');
  const chitra = await cardOf(kidC);
  check('the ID card API gives a QR payload and an SVG', /^SC:[0-9a-f]{32}$/.test(chitra.qr_payload) && chitra.qr_svg.includes('<svg'));
  await pg.locator('#scan-code').fill(chitra.qr_payload); await pg.locator('#scan-code').press('Enter');
  check('scanning the card marks the student present', await has(pg, `Chitra ${sfx} — marked Present.`));
  await pg.locator('#scan-code').fill(chitra.qr_payload); await pg.locator('#scan-code').press('Enter');
  check('scanning it again says it was already marked', await has(pg, `Chitra ${sfx} was already marked (Present).`));
  await pg.locator('#scan-code').fill('SC:' + '0'.repeat(32)); await pg.locator('#scan-code').press('Enter');
  check('an unknown card is refused with a clear message', await has(pg, 'This card is not recognised'));

  // ---------------- the sheet in the Schedule panel
  await pg.click('nav >> text=Schedule'); await pg.waitForURL('**/center/schedule');
  await pg.locator('button').filter({ hasText: `Evening ${sfx}` }).first().click();
  check('the class opens with the attendance sheet and the scanned student already present', (await has(pg, 'Mark everyone not yet marked as present')) && (await pg.locator(`[data-student="Chitra ${sfx}"]`).innerText()).includes('QR'));
  const row = pg.locator(`[data-student="Anika ${sfx}"]`);
  await row.locator('select').selectOption('absent'); await row.locator('input').fill('Fever');
  await pg.getByRole('button', { name: 'Save attendance' }).click();
  check('Anika is saved as absent with a reason', await has(pg, 'Attendance saved.'));
  await pg.getByRole('button', { name: 'Mark everyone not yet marked as present' }).click();
  await pg.waitForFunction(() => document.querySelector('#att-summary')?.textContent?.includes('2 present'), null, { timeout: 10000 }).catch(() => undefined);
  const sum = await pg.locator('#att-summary').innerText();
  check('"everyone else present" fills the rest: 2 present · 1 absent · 0 not marked', /2 present/.test(sum) && /1 absent/.test(sum) && /0 not marked/.test(sum), sum);
  const roster = (await api(`/sessions/${nowClass.b.id}/attendance`, {}, tk)).b;
  check('the roster API agrees (reason kept, QR method kept)', roster.students.find((s) => s.name.startsWith('Anika')).absence_reason === 'Fever' && roster.students.find((s) => s.name.startsWith('Chitra')).method === 'qr');

  // ---------------- a locked class: correction asked by API, decided in the UI
  const locked = (await api(`/sessions/${oldClass.b.id}/attendance`, {}, tk)).b;
  check('a four-day-old class is locked for direct edits', locked.window.locked === true && (await api(`/sessions/${oldClass.b.id}/attendance`, { method: 'PUT', body: { rest: 'present' } }, tk)).b.code === 'ATTENDANCE_LOCKED');
  const corr = await api('/attendance/corrections', { method: 'POST', body: { session_id: oldClass.b.id, student_id: kid.id, requested_status: 'present', reason: 'The scanner was off' } }, tk);
  check('a correction request is accepted', corr.s === 201);
  await pg.click('nav >> text=Attendance'); await pg.waitForURL('**/center/attendance');
  await pg.click('#att-tab-corrections');
  check('the queue shows it', await has(pg, `Anika ${sfx}`) && (await has(pg, 'The scanner was off')));
  await pg.getByRole('button', { name: 'Approve' }).first().click();
  check('approving applies it', await has(pg, 'Request approved.'));
  check('the old class now shows Anika present', (await api(`/sessions/${oldClass.b.id}/attendance`, {}, tk)).b.students.find((s) => s.name.startsWith('Anika')).status === 'present');

  // ---------------- reports
  await pg.click('#att-tab-reports');
  await pickOpt(pg.locator('#rep-batch'), `Evening ${sfx}`); await pg.getByRole('button', { name: 'Show', exact: true }).click();
  check('the batch report lists the students with percentages', (await has(pg, `Babul ${sfx}`)) && /%/.test(await pg.locator('#rep-table').innerText()));
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }), pg.getByRole('button', { name: 'Download CSV' }).click()]);
  check('the CSV downloads with the batch code in its name', dl.suggestedFilename().startsWith('attendance-EVE-'), dl.suggestedFilename());
  const [dx] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }), pg.click('#rep-xlsx')]);
  const xp = await dx.path(); const xb = (await import('node:fs')).readFileSync(xp);
  check('the Excel file downloads and is a real .xlsx (zip)', dx.suggestedFilename().endsWith('.xlsx') && xb.subarray(0, 2).toString() === 'PK', dx.suggestedFilename());
  const [pop] = await Promise.all([pg.context().waitForEvent('page', { timeout: 10000 }), pg.click('#rep-pdf')]);
  await pop.waitForLoadState();
  check('the print view lists the students', (await pop.locator('table').innerText()).includes(`Babul ${sfx}`));
  await pop.close();

  // ---------------- ID card tab
  await pg.click('#att-tab-cards'); await pg.fill('#card-search', `Babul ${sfx}`);
  await pg.getByRole('button', { name: new RegExp(`Babul ${sfx}`) }).click();
  check('the ID card shows the QR code', await pg.locator('#id-card svg').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));

  // ---------------- teacher attendance tab
  await pg.click('#att-tab-teachers');
  check('the teacher day sheet lists the teachers', await has(pg, `Mr Karim ${sfx}`));
  await pg.getByRole('group', { name: `Status: Mr Karim ${sfx}` }).getByRole('button', { name: 'Present', exact: true }).click();
  check('a day can be set by hand', await has(pg, 'Attendance saved.'));
  // leave filed on a teacher's behalf, decided, and the month summary
  await pg.click('#tt-leave'); await pg.getByRole('button', { name: 'New leave request' }).click();
  const lf = pg.locator('#leave-form'); await lf.locator('select').selectOption({ label: `Mr Karim ${sfx}` }); await lf.locator('input[placeholder]').fill('Family event');
  const inDays = (n) => iso(new Date(dhaka().getTime() + n * 86400_000)); const dts = lf.locator('input[type=date]'); await dts.nth(0).fill(inDays(10)); await dts.nth(1).fill(inDays(11));
  await lf.getByRole('button', { name: 'Save leave request' }).click();
  check('a leave can be filed for a teacher and shows as waiting', (await has(pg, 'Leave request saved.')) && (await has(pg, 'Family event')));
  await pg.locator('#leave-list').getByRole('button', { name: 'Approve', exact: true }).click();
  await has(pg, 'No leave requests');
  await pg.click('#leave-approved');
  check('approving moves it to the Approved list', await has(pg, 'Family event'));
  await pg.click('#tt-month'); await pg.locator('#month-teacher').selectOption({ label: `Mr Karim ${sfx}` });
  check('the monthly summary shows the counts and hours', (await has(pg, 'Hours worked')) && /Present/.test(await pg.locator('#month-summary').innerText()));

  // ---------------- the emails
  const mails = async () => { for (let i = 0; i < 40; i++) { const out = execSync(`docker logs sc-notify-app-1 --since ${startedAt} 2>&1 | grep email.skipped_reserved_address || true`, { encoding: 'utf8' }).replace(/\\/g, ''); if (out.includes('was absent')) return out; await sleep(750); } return ''; };
  const log = await mails();
  const lines = (t) => log.split('\n').filter((l) => l.includes(t));
  check('the guardian was emailed that Anika was absent', lines('was absent').some((l) => l.includes('"to":"m***@example.test"')), log.slice(-300));
  check('and Anika herself too (she has an email)', lines('was absent').some((l) => l.includes('"to":"k***@example.test"')));

  // ---------------- the student's portal
  const since = new Date(Date.now() - 1000).toISOString();
  check('the student is invited', (await api(`/students/${kid.id}/invite`, { method: 'POST', body: {} }, tk)).s === 200);
  const code = await codeSince(since);
  check('the student sets a password', (await api('/auth/invite/accept', { method: 'POST', body: { identifier: kidMail, otp: code, password: STU, tenant_slug: reg.tenant.slug } })).s === 204);
  const sp = await mkPage();
  await signIn(sp, WEB, kidMail, STU, '**/student');
  await sp.click('nav a[href="/student/attendance"]');
  check('the student portal shows attendance with a percentage and the latest classes', (await has(sp, `Anika ${sfx}`)) && /%/.test(await sp.locator('#att-history').innerText()) && (await has(sp, 'Latest classes')));
  const stuTok = (await api('/auth/login', { method: 'POST', body: { identifier: kidMail, password: STU } })).b.access_token;
  const mine = (await api('/me/attendance', {}, stuTok)).b.data;
  check('GET /me/attendance returns only this student (1 absent, 1 present)', mine.length === 1 && mine[0].summary.absent === 1 && mine[0].summary.attended === 1, JSON.stringify(mine[0]?.summary));
  check('a student cannot read another student\'s report', (await api(`/reports/attendance/student/${kidB.id}`, {}, stuTok)).s === 403);
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); try { const pgs = browser.contexts().flatMap((c) => c.pages()); const last = pgs[0]; console.log('PAGE:', (await last.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500)); } catch { /* ignore */ } }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
