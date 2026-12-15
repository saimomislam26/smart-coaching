// Scheduling through the whole stack and the admin panel (M4, slice 1): a weekly class from the Batches page → generate dated classes → the week calendar →
// a double booking is refused with a clear message → move / substitute / cancel / complete → a student sees the class on their own portal.
// Throw-away "E2E People …" center (removed by cleanup.sh). Needs docker (the student's invite code is read from Notify's dev log) and playwright-core. See README.md.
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
const branch = (await api('/branches', {}, tk)).b.data[0];
const room = (await api(`/branches/${branch.id}/classrooms`, { method: 'POST', body: { name: `Room A ${sfx}` } }, tk)).b;
const karim = (await api('/teachers', { method: 'POST', body: { name: `Mr Karim ${sfx}`, email: `akarim${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
const rina = (await api('/teachers', { method: 'POST', body: { name: `Ms Rina ${sfx}`, email: `brina${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
const salam = (await api('/teachers', { method: 'POST', body: { name: `Dr Salam ${sfx}`, email: `csalam${sfx}@example.test`, subject_ids: [maths.id] } }, tk)).b;
const mkBatch = async (name, code) => { const b = (await api('/batches', { method: 'POST', body: { name, code, class_id: cls.id, capacity: 30, subject_ids: [maths.id] } }, tk)).b; await api(`/batches/${b.id}/status`, { method: 'POST', body: { status: 'open' } }, tk); return b; };
const evening = await mkBatch(`Evening ${sfx}`, `EVE-${sfx}`.toUpperCase()); const morning = await mkBatch(`Morning ${sfx}`, `MOR-${sfx}`.toUpperCase());
const kid = (await api('/students', { method: 'POST', body: { name: `Sched Kid ${sfx}`, email: kidMail, class_id: cls.id } }, tk)).b;
const enr = (await api('/enrollments', { method: 'POST', body: { student_id: kid.id, batch_id: evening.id } }, tk)).b; await api(`/enrollments/${enr.id}/approve`, { method: 'POST', body: {} }, tk);
check('a center with two batches, two teachers, a room and an enrolled student', !!evening.id && !!morning.id && !!kid.id && !!room.id);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
const mkPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); }); await autoConfirm(p); return p; };
const has = (pg, t, ms = 10000) => pg.getByText(t, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
const signIn = async (pg, base, id, pw, url) => { await pg.goto(`${base}/login`); await pg.fill('#id', id); await pg.fill('#pw', pw); await pg.click('button[type=submit]'); await pg.waitForURL(url, { timeout: 20000 }); await pg.waitForSelector('nav a, h1'); };

try {
  const pg = await mkPage();
  await signIn(pg, ADMIN, phone, OWN, '**/center');
  // ---------------- weekly class from the Batches page
  await pg.click('nav >> text=Batches'); await pg.waitForURL('**/center/batches');
  await pg.locator('tr', { hasText: `Evening ${sfx}` }).getByRole('button', { name: 'Schedule' }).click();
  check('the batch schedule panel opens, empty at first', (await has(pg, 'Weekly schedule: Evening')) && (await has(pg, 'No weekly class yet')));
  await pg.getByLabel('Day', { exact: true }).selectOption(String(tomorrowWd));
  await pg.getByLabel('From', { exact: true }).first().fill('16:00'); await pg.getByLabel('To', { exact: true }).first().fill('17:00');
  await pickOpt(pg.getByLabel('Teacher', { exact: true }), `Mr Karim ${sfx}`); await pg.getByLabel('Room', { exact: true }).selectOption({ label: `Room A ${sfx}` });
  await pg.getByRole('button', { name: 'Add weekly class' }).click();
  check('the weekly class is added', (await has(pg, 'Weekly class added.')) && (await has(pg, '16:00–17:00')));
  await pg.getByRole('button', { name: 'Generate', exact: true }).click();
  check('generating creates the dated classes for the next four weeks', (await has(pg, 'created')) && /\b4\b|\b5\b/.test(await pg.getByRole('status').innerText()));
  await pg.getByRole('button', { name: 'Generate', exact: true }).click();
  check('generating again creates nothing new (no duplicates)', await pg.waitForFunction(() => /\b0\b\s*created/.test(document.querySelector('[role=status]')?.textContent ?? ''), null, { timeout: 8000 }).then(() => true).catch(() => false));
  // the weekly rule of the second batch collides: same teacher and room, overlapping
  const clash = await api(`/batches/${morning.id}/schedule-rules`, { method: 'POST', body: { weekday: tomorrowWd, start_time: '16:30', end_time: '17:30', teacher_id: karim.id } }, tk);
  check('a weekly class that double-books the teacher is refused (409)', clash.s === 409 && clash.b.code === 'SCHEDULE_CONFLICT', JSON.stringify(clash).slice(0, 200));

  // ---------------- the calendar
  await pg.click('nav >> text=Schedule'); await pg.waitForURL('**/center/schedule');
  const weekOk = (await has(pg, `Evening ${sfx}`)) && (await has(pg, `Mr Karim ${sfx}`)) && (await has(pg, `Room A ${sfx}`));
  check('the week calendar shows the class with batch, teacher and room', weekOk, weekOk ? '' : (await pg.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400));
  await pg.getByRole('button', { name: 'Month' }).click();
  await pg.locator('button').filter({ hasText: `Evening ${sfx}` }).first().waitFor({ timeout: 8000 }).catch(() => undefined);
  let monthN = 0;
  for (let i = 0; i < 20 && monthN < 3; i++) { monthN = await pg.locator('button').filter({ hasText: `Evening ${sfx}` }).count(); if (monthN < 3) await sleep(500); }      // wait for the month data to replace the week
  check('the month view lists the generated classes', monthN >= 3, `count ${monthN}`);
  await pg.getByRole('button', { name: 'Week' }).click();
  await pickOpt(pg.getByLabel('Batch', { exact: true }), `Morning ${sfx}`);
  check('filtering by another batch hides the class', await pg.locator('button').filter({ hasText: `Evening ${sfx}` }).first().waitFor({ state: 'detached', timeout: 8000 }).then(() => true).catch(() => false));
  await pg.getByLabel('Batch', { exact: true }).selectOption('');

  // ---------------- a one-time class that collides
  await pg.getByRole('button', { name: 'Add a one-time class' }).click();
  await pickOpt(pg.locator('#c-batch'), `Morning ${sfx}`); await pg.fill('#c-date', tomorrow); await pg.fill('#c-from', '16:30'); await pg.fill('#c-to', '17:30');
  await pickOpt(pg.locator('#c-teacher'), `Mr Karim ${sfx}`);
  await pg.getByRole('button', { name: 'Save' }).click();
  check('a double booking says who is busy and when', (await has(pg, 'already booked')) && (await has(pg, `Evening ${sfx}`)));
  await pickOpt(pg.locator('#c-teacher'), `Ms Rina ${sfx}`);
  await pg.getByRole('button', { name: 'Save' }).click();
  check('with the other teacher it is saved', await has(pg, 'Class added.'));

  // ---------------- the class actions
  await pg.locator('button').filter({ hasText: `Evening ${sfx}` }).first().click();
  check('the class details open', (await has(pg, 'Change or move this class')) && (await has(pg, 'Substitute teacher')));
  await pickOpt(pg.locator('#s-teacher'), `Ms Rina ${sfx}`);
  await pg.getByRole('button', { name: 'Save changes' }).click();
  check('changing to a busy teacher is refused with a clear reason', await has(pg, 'already booked'));
  await pickOpt(pg.locator('#s-teacher'), `Mr Karim ${sfx}`);
  await pg.getByRole('button', { name: 'Find a substitute' }).click();
  check('substitute suggestions list the free teachers', await has(pg, 'Suggested teachers') || await has(pg, `Ms Rina ${sfx}`));
  const sugg = pg.getByRole('list', { name: 'Suggested teachers' });
  const offered = await sugg.innerText();
  check('Dr Salam (teaches Maths, free) is offered; the busy Ms Rina and the own teacher are not', offered.includes(`Dr Salam ${sfx}`) && !offered.includes(`Ms Rina ${sfx}`) && !offered.includes(`Mr Karim ${sfx}`) && offered.includes('teaches this subject'), offered);
  await sugg.getByRole('button', { name: 'Assign' }).first().click();
  check('the substitute is set', (await has(pg, 'Substitute set.')) && (await has(pg, 'instead of')));
  await pg.locator('#s-from').fill('18:00'); await pg.locator('#s-to').fill('19:00');
  await pg.getByRole('button', { name: 'Move (keep a record)' }).click();
  check('moving the class keeps the old one as "moved" and shows the new time', await has(pg, 'Class moved.'));
  const moved = (await api(`/sessions?from=${tomorrow}&to=${tomorrow}&batch_id=${evening.id}`, {}, tk)).b.data;
  check('both records exist: the old one rescheduled, the new one scheduled at 18:00', moved.some((s) => s.status === 'rescheduled') && moved.some((s) => s.status === 'scheduled' && s.start_time === '18:00'), JSON.stringify(moved.map((s) => [s.status, s.start_time])));
  await pg.locator('#s-reason').fill('Holiday of the teacher');
  await pg.getByRole('button', { name: 'Cancel class' }).click();
  check('cancelling shows the class as cancelled', await has(pg, 'Class cancelled.'));
  check('the cancelled class stays visible with its reason', await has(pg, 'Holiday of the teacher'));

  // ---------------- complete a class that has already started (today, early morning)
  const todayDate = iso(dhaka());
  const early = await api('/sessions', { method: 'POST', body: { batch_id: evening.id, date: todayDate, start_time: '00:05', end_time: '00:35', teacher_id: rina.id } }, tk);
  check('a class earlier today exists', early.s === 201, JSON.stringify(early).slice(0, 200));
  await pg.reload(); await pg.waitForSelector('nav a');
  await pg.locator('button').filter({ hasText: '00:05–00:35' }).first().click();
  await pg.locator('#s-topic').fill('Quadratic equations'); await pg.locator('#s-announce').fill('Test next Sunday');
  await pg.getByRole('button', { name: 'Mark complete' }).click();
  check('a started class can be marked as taken, with topic and announcement', (await has(pg, 'Class marked as taken.')) && (await has(pg, 'Quadratic equations')));

  // ---------------- the student's own portal
  const since = new Date(Date.now() - 1000).toISOString();
  check('the student is invited', (await api(`/students/${kid.id}/invite`, { method: 'POST', body: {} }, tk)).s === 200);
  const code = await codeSince(since);
  check('the student sets a password', (await api('/auth/invite/accept', { method: 'POST', body: { identifier: kidMail, otp: code, password: STU, tenant_slug: reg.tenant.slug } })).s === 204);
  const sp = await mkPage();
  await signIn(sp, WEB, kidMail, STU, '**/student');
  check('the student portal lists the upcoming classes of the enrolled batch', (await has(sp, 'Upcoming classes')) && (await has(sp, `Evening ${sfx}`)));
  check('and not the other batch', (await sp.getByText(`Morning ${sfx}`).count()) === 0);
  const mine = (await api('/me/schedule', {}, (await api('/auth/login', { method: 'POST', body: { identifier: kidMail, password: STU } })).b.access_token)).b.data;
  check('GET /me/schedule gives the student only their batch', mine.length > 0 && mine.every((s) => s.batch_id === evening.id));
  // ---------------- the emails (Notify's dev log shows what would be sent; example.test addresses are never really mailed)
  const subjects = async (want) => { for (let i = 0; i < 40; i++) { const out = execSync(`docker logs sc-notify-app-1 --since ${startedAt} 2>&1 | grep email.skipped_reserved_address || true`, { encoding: 'utf8' }).replace(/\\/g, ''); if (want.every((w) => out.includes(w))) return out; await sleep(750); } return execSync(`docker logs sc-notify-app-1 --since ${startedAt} 2>&1 | grep email.skipped_reserved_address || true`, { encoding: 'utf8' }).replace(/\\/g, ''); };
  const log = await subjects(['Class moved', 'Class cancelled', 'You take a class', 'Announcement from']);
  const lines = (t) => log.split('\n').filter((l) => l.includes(t));
  check('the student was emailed that the class moved (to the new time)', lines('Class moved').some((l) => l.includes('"to":"k***@example.test"') && l.includes('18:00')), log.slice(-400));
  check('the student was emailed that the class was cancelled', lines('Class cancelled').some((l) => l.includes('k***@example.test')));
  check('the substitute teacher was emailed that they take the class', lines('You take a class').some((l) => l.includes('c***@example.test')));
  check('the original teacher was emailed that the class is covered', lines('Your class is covered').some((l) => l.includes('a***@example.test')));
  check('the announcement written at completion reached the student', lines('Announcement from').some((l) => l.includes('k***@example.test')));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); try { const pgs = browser.contexts().flatMap((c) => c.pages()); const last = pgs[0]; console.log('PAGE:', (await last.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 900)); } catch { /* ignore */ } }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
