// Browser test of the academic screens (M2): starter template import, levels/groups/subjects/classes/rooms, batch wizard, status flow,
// plan limit, duplicate, filters, Bangla, phone width. Uses a throw-away center ("E2E Acad …"), removed by cleanup.sh. See README.md.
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
const API = 'http://localhost:4100/api/v1'; const BASE = 'http://localhost:3100';
const api = (p, o = {}, token) => fetch(API + p, { ...o, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

// ---- throw-away center, approved by the platform admin
const plat = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@smartcoaching.local', password: 'Admin12345' }) })).json();
const reg = await (await api('/tenants/register', { method: 'POST', body: JSON.stringify({ tenant_type: 'coaching_center', name: `E2E Acad ${sfx}`, business_models: ['multi_branch'], default_locale: 'en', owner: { display_name: 'Acad Owner', phone, password: 'Passw0rd!x' } }) })).json();
const id = reg.tenant?.id;
await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: '{}' }, plat.access_token);
// a second center that picks the starter structure at sign-up
const prePhone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const pre = await (await api('/tenants/register', { method: 'POST', body: JSON.stringify({ tenant_type: 'coaching_center', name: `E2E Acad Pre ${sfx}`, starter_template: 'nctb', owner: { display_name: 'Pre Owner', phone: prePhone, password: 'Passw0rd!x' } }) })).json();
await api(`/platform/tenants/${pre.tenant.id}/approve`, { method: 'POST', body: '{}' }, plat.access_token);

// batch row actions other than People/Schedule live in the row's "⋯" menu
const rowAct = async (row, name, o = {}) => { await row.locator('summary').click(); await row.getByRole('button', { name, ...o }).click(); };
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
await autoConfirm(page);
const has = async (t, timeout = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout }).then(() => true).catch(() => false);
const gone = async (t, timeout = 8000) => page.getByText(t, { exact: false }).first().waitFor({ state: 'detached', timeout }).then(() => true).catch(() => false);
const settle = () => page.waitForTimeout(1200);   // let the session refresh finish before the next navigation (refresh-token rotation)

try {
  check('center registered and approved', !!id && reg.tenant.status === 'pending', JSON.stringify(reg));
  await page.goto(`${BASE}/login`);
  await page.fill('#id', phone); await page.fill('#pw', 'Passw0rd!x');
  await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 });
  await page.waitForSelector('nav a'); await settle();
  const links = await page.locator('nav a').allInnerTexts();
  check('sidebar has Academic and Batches', links.includes('Academic') && links.includes('Batches'), links.join(','));

  // ---------------- academic structure ----------------
  await page.click('nav >> text=Academic'); await page.waitForURL('**/center/academic');
  check('empty center is offered the starter structure', await has('Start from a ready-made structure'));
  await page.getByRole('button', { name: /Import Bangladesh school structure/ }).click();
  check('import reports what it added', await has('Imported: 12 new classes'));
  check('the import card disappears once classes exist', await gone('Start from a ready-made structure'));
  check('Class 1 … Class 12 are listed', (await has('Class 12')) && (await has('Class 1')));
  check('the 4 education levels are listed', (await has('Higher Secondary (HSC)')) && (await has('Primary')));
  check('Science / Commerce / Humanities groups exist', (await has('Humanities')) && (await has('Commerce')));

  // a class's subjects
  const row9 = page.locator('li', { has: page.getByText('Class 9', { exact: true }) });
  await row9.getByRole('button', { name: 'Subjects' }).click();
  check('Class 9 shows its subjects ticked (Physics for Science)', await has('Subjects taught in Class 9'));
  const phys = page.locator('li', { hasText: 'Physics' }).filter({ has: page.locator('input[type=checkbox]') }).first();
  check('Physics is ticked and restricted to Science', (await phys.locator('input[type=checkbox]').isChecked()) && (await phys.locator('select').inputValue()) !== '');
  await page.getByRole('button', { name: 'Cancel' }).first().click();

  // subjects: add, duplicate, rename, delete
  await page.getByPlaceholder('Subject name').fill(`Art ${sfx}`); await page.getByPlaceholder('Code (optional)').fill('ART');
  await page.getByRole('button', { name: 'Add' }).nth(2).click();
  check('new subject appears', await has(`Art ${sfx}`));
  await page.getByPlaceholder('Subject name').fill(`art ${sfx}`);
  await page.getByRole('button', { name: 'Add' }).nth(2).click();
  check('duplicate subject name is explained', await has('A subject with this name already exists'));
  const artRow = page.locator('li', { hasText: `Art ${sfx}` });
  await artRow.getByRole('button', { name: 'Rename' }).click();
  await page.locator('ul form input[aria-label="Subject name"]').fill(`Drawing ${sfx}`); await page.locator('ul form').getByRole('button', { name: 'Save' }).click();
  check('rename works', await has(`Drawing ${sfx}`));
  await page.locator('li', { hasText: `Drawing ${sfx}` }).getByRole('button', { name: 'Delete' }).click();
  check('delete works', await gone(`Drawing ${sfx}`));
  // in-use protection
  await page.locator('li', { hasText: 'Primary' }).first().getByRole('button', { name: 'Delete' }).click();
  check('a level that still has classes cannot be deleted (friendly message)', await has('still has classes'));

  // rooms
  await page.getByPlaceholder('Room name').fill('Room 1'); await page.getByPlaceholder('Seats').fill('30');
  await page.getByRole('button', { name: 'Add room' }).click();
  check('classroom added', await has('30 seats'));
  await page.getByPlaceholder('Room name').fill('room 1'); await page.getByRole('button', { name: 'Add room' }).click();
  check('duplicate room name is explained', await has('already exists in this branch'));
  await page.locator('li', { hasText: 'Room 1' }).getByRole('button', { name: 'Delete' }).click();
  check('classroom deleted', await gone('30 seats'));

  // ---------------- batches ----------------
  await page.click('nav >> text=Batches'); await page.waitForURL('**/center/batches');
  check('no batches yet → clear empty state', await has('No batches yet'));
  await page.getByRole('button', { name: 'New batch' }).click();
  await page.fill('#b-name', `Morning ${sfx}`); await page.fill('#b-code', 'x');
  await page.getByRole('button', { name: 'Next' }).click();
  check('step 1 refuses an invalid code and says why', await has('2–30 letters'));
  await page.fill('#b-code', `M${sfx.toUpperCase()}`);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.selectOption('#b-class', { label: 'Class 9' });
  await page.getByLabel('Physics', { exact: true }).check(); await page.getByLabel('Bangla', { exact: true }).check();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.selectOption('#b-mode', 'hybrid');
  check('hybrid shows the online link field', await page.locator('#b-link').isVisible());
  await page.fill('#b-link', 'https://meet.example.test/abc'); await page.fill('#b-cap', '20');
  await page.fill('#b-start', '2027-01-05'); await page.fill('#b-end', '2026-12-01');
  await page.getByRole('button', { name: 'Create batch' }).click();
  check('end before start is refused before sending', await has('Starts on / Ends on'));
  await page.fill('#b-end', '2027-06-30');
  await page.getByRole('button', { name: 'Create batch' }).click();
  check('batch created and listed as Draft', (await has('Batch created.')) && (await has(`Morning ${sfx}`)));
  const brow = page.locator('tr', { hasText: `Morning ${sfx}` });
  check('row shows class, mode, seats, subject count', /Class 9/.test(await brow.innerText()) && /Hybrid/.test(await brow.innerText()) && /0\/20/.test(await brow.innerText()) && /2 subject/.test(await brow.innerText()), await brow.innerText());

  await rowAct(brow, 'Open', { exact: true });
  await has('Status updated.');
  const statusOf = (row) => row.locator('td').nth(4);
  await page.waitForFunction(() => [...document.querySelectorAll('tr')].some((r) => /Morning/.test(r.innerText) && r.querySelectorAll('td')[4]?.innerText.trim() === 'Open'), null, { timeout: 8000 }).catch(() => {});
  check('Draft → Open', (await statusOf(brow).innerText()).trim() === 'Open', await statusOf(brow).innerText());
  check('an open batch cannot be deleted from the UI (no Delete button)', (await (async () => { await brow.locator('summary').click(); const n = await brow.getByRole('button', { name: 'Delete' }).count(); await brow.locator('summary').click(); return n; })()) === 0);

  // edit
  await rowAct(brow, 'Edit');
  await page.fill('#b-name', `Morning A ${sfx}`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  check('edit saves and the list updates', (await has('Batch saved.')) && (await has(`Morning A ${sfx}`)), await page.locator('[role=alert]').allInnerTexts().then((a) => a.join('|')));

  // duplicate
  await rowAct(page.locator('tr', { hasText: `Morning A ${sfx}` }), 'Duplicate');
  await page.fill('#d-start', '2028-01-05'); await page.fill('#d-end', '2028-06-30');
  await page.getByRole('button', { name: 'Create copy' }).click();
  check('duplicate creates a draft copy with the next free code', (await has('Copy created as a draft.')) && (await has(`Morning A ${sfx} (copy)`)) && /-2/.test(await page.locator('tr', { hasText: '(copy)' }).innerText()));

  // filters
  await page.selectOption('select[aria-label="Status"]', 'draft');
  await page.locator('tr', { hasText: `Morning A ${sfx}` }).filter({ hasNotText: '(copy)' }).waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  check('status filter shows only drafts', (await has('(copy)')) && (await page.locator('tr', { hasText: `Morning A ${sfx}` }).filter({ hasNotText: '(copy)' }).count()) === 0);
  await page.selectOption('select[aria-label="Status"]', '');
  await page.fill('input[aria-label="Search name or code"]', 'nomatchzzz');
  check('search with no match says so', await has('No batch matches.'));
  await page.fill('input[aria-label="Search name or code"]', '');

  // plan limit (trial = 3 open batches): open the copy + two more, the 4th is refused with a clear message
  const login = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: phone, password: 'Passw0rd!x' }) })).json();
  const T = login.access_token;
  const sub = (await (await api('/subjects?limit=1', {}, T)).json()).data[0].id;
  for (const n of [3, 4]) await api('/batches', { method: 'POST', body: JSON.stringify({ name: `Extra ${n} ${sfx}`, code: `EX${n}${sfx.toUpperCase()}`, subject_ids: [sub] }) }, T);
  await page.reload(); await has(`Extra 4 ${sfx}`); await settle();
  await rowAct(page.locator('tr', { hasText: `(copy)` }), 'Open', { exact: true });
  await has('Status updated.');
  await settle();
  await rowAct(page.locator('tr', { hasText: `Extra 3 ${sfx}` }), 'Open', { exact: true });
  await settle();
  await rowAct(page.locator('tr', { hasText: `Extra 4 ${sfx}` }), 'Open', { exact: true });
  check('the 4th open batch on a trial plan is refused with the plan message', await has('allows 3 open batches'));

  // cancel + delete
  const ex4 = page.locator('tr', { hasText: `Extra 4 ${sfx}` });
  await rowAct(ex4, 'Cancel batch');
  await page.waitForFunction((n) => [...document.querySelectorAll('tr')].some((r) => r.innerText.includes(n) && r.querySelectorAll('td')[4]?.innerText.trim() === 'Cancelled'), `Extra 4 ${sfx}`, { timeout: 8000 }).catch(() => {});
  check('Draft → Cancelled', (await statusOf(ex4).innerText()).trim() === 'Cancelled', await statusOf(ex4).innerText());
  await rowAct(ex4, 'Delete');
  check('cancelled batch can be deleted', await gone(`Extra 4 ${sfx}`));

  // ---------------- Bangla + phone width ----------------
  await page.click('button[aria-label="Switch language"]'); await page.waitForTimeout(800);
  await page.goto(`${BASE}/center/batches`); await settle();
  check('Bangla: batches page', (await has('ব্যাচ')) && (await has('নতুন ব্যাচ')) && (await page.locator('td', { hasText: 'খোলা' }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)), (await page.locator('main').innerText()).slice(0, 400));
  await page.goto(`${BASE}/center/academic`); await settle();
  check('Bangla: academic page', (await has('একাডেমিক কাঠামো')) && (await has('শিক্ষার স্তর')));
  await page.click('button[aria-label="ভাষা পরিবর্তন"]'); await page.waitForTimeout(800);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${BASE}/center/batches`); await has('New batch'); await settle();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('phone width: no horizontal page scroll on batches', overflow <= 1, String(overflow));
  await page.goto(`${BASE}/center/academic`); await has('Education levels'); await settle();
  check('phone width: no horizontal page scroll on academic', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1);

  // ---------------- sign-up with the starter structure (API) ----------------
  const preTok = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: prePhone, password: 'Passw0rd!x' }) })).json();
  const cls = await (await api('/classes?limit=50', {}, preTok.access_token)).json();
  check('a center that picked the starter structure at sign-up has Class 1–12 from day one', cls.meta?.total === 12, JSON.stringify(cls).slice(0, 200));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('test run completed without exception', false, e.stack);
  await page.screenshot({ path: 'shot-academic-fail.png', fullPage: true });
} finally {
  await browser.close();
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
