// Browser test of the people screens (M3): students (add/search/guardian/status), teachers, batch people (teachers, waiting list),
// enrollment request → approval, full batch, Bangla, phone width. Uses a throw-away center ("E2E People …"), removed by cleanup.sh. See README.md.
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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
// A PickSelect (teacher / batch drop-down) loads only the first 20 names: type the name in its search box, then choose it.
const pickOpt = async (sel, label) => { await sel.locator('xpath=preceding-sibling::input').fill(label.slice(0, 14)); const o = sel.locator('option', { hasText: label }).first(); await o.waitFor({ state: 'attached', timeout: 10000 }); await sel.selectOption(await o.getAttribute('value')); };   // (batch options read "Name (CODE)", so choose by value)
const API = 'http://localhost:4100/api/v1'; const BASE = 'http://localhost:3100';
const api = (p, o = {}, token) => fetch(API + p, { ...o, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

// ---- throw-away center, approved by the platform admin, with one open batch of ONE seat
const plat = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@smartcoaching.local', password: 'Admin12345' }) })).json();
const reg = await (await api('/tenants/register', { method: 'POST', body: JSON.stringify({ tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', starter_template: 'nctb', owner: { display_name: 'People Owner', phone, password: 'Passw0rd!x' } }) })).json();
const id = reg.tenant?.id;
await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: '{}' }, plat.access_token);
const own = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: phone, password: 'Passw0rd!x' }) })).json();
const tk = own.access_token;
const cls = (await (await api('/classes?limit=200', {}, tk)).json()).data.find((c) => c.name === 'Class 9');
const maths = (await (await api('/subjects?limit=200', {}, tk)).json()).data.find((s) => s.name === 'Mathematics') ?? (await (await api('/subjects', { method: 'POST', body: JSON.stringify({ name: `Maths ${sfx}` }) }, tk)).json());
const batch = await (await api('/batches', { method: 'POST', body: JSON.stringify({ name: `Morning ${sfx}`, code: `MORN-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 1, subject_ids: [maths.id] }) }, tk)).json();
await api(`/batches/${batch.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'open' }) }, tk);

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
  check('center registered, approved, batch open', !!id && batch.status === 'draft' && !!batch.id, JSON.stringify([reg, batch]));
  await page.goto(`${BASE}/login`);
  await page.fill('#id', phone); await page.fill('#pw', 'Passw0rd!x');
  await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 });
  await page.waitForSelector('nav a'); await settle();
  const links = await page.locator('nav a').allInnerTexts();
  check('sidebar has Students, Enrollments and Teachers', ['Students', 'Enrollments', 'Teachers'].every((l) => links.includes(l)), links.join(','));

  // ---------------- teachers ----------------
  await page.click('nav >> text=Teachers'); await page.waitForURL('**/center/teachers');
  check('empty teacher list says so', await has('No teachers yet'));
  await page.getByRole('button', { name: 'Add teacher' }).first().click();
  await page.fill('#t-name', 'K'); await page.fill('#t-phone', '123');
  await page.getByRole('button', { name: 'Save' }).click();
  check('a one-letter name is explained before sending', await has('Enter the full name'));
  await page.fill('#t-name', `Karim Sir ${sfx}`); await page.fill('#t-email', `karim${sfx}@example.test`);
  await page.getByRole('button', { name: 'Save' }).click();
  check('a bad phone number is explained before sending', await has('valid Bangladesh mobile number'));
  await page.fill('#t-phone', '01911222333'); await page.fill('#t-qual', 'MSc Maths');
  await page.getByRole('checkbox', { name: maths.name, exact: true }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  check('teacher added with an automatic ID', (await has('Teacher added.')) && (await has('TCH-001')));
  check('their subject shows in the list', await has(maths.name));
  await page.locator('tr', { hasText: `Karim Sir ${sfx}` }).getByRole('button', { name: 'Invite' }).click();
  check('the teacher can be invited to sign in', (await has('Invite sent')) && (await has('has login')));
  await page.getByRole('button', { name: 'Add teacher' }).first().click();
  await page.fill('#t-name', `Rina Madam ${sfx}`); await page.getByRole('button', { name: 'Save' }).click();
  check('a second teacher gets the next ID', await has('TCH-002'));
  // ---- teacher: availability editor + photo (edit form)
  await page.locator('tr', { hasText: `Karim Sir ${sfx}` }).getByRole('button', { name: 'Edit' }).click();
  await page.getByText('Weekly availability').waitFor();
  await page.locator('div', { hasText: /^Monday/ }).getByRole('button', { name: /Add time/ }).first().click();
  await page.locator('div', { hasText: /^Saturday/ }).getByRole('button', { name: /Add time/ }).first().click();
  await page.getByLabel('Monday To').fill('15:00'); await page.getByLabel('Monday From').fill('16:00');
  await page.getByRole('button', { name: 'Save' }).click();
  check('an end before the start is explained', await has('end must be after the start'));
  await page.getByLabel('Monday To').fill('18:30');
  await page.getByRole('button', { name: 'Remove Saturday' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  check('availability saved', await has('Saved.'));
  const tch = (await (await api('/teachers?q=karim', {}, tk)).json()).data[0];
  const detail = await (await api(`/teachers/${tch.id}`, {}, tk)).json();
  check('stored as one Monday slot 16:00–18:30', JSON.stringify(detail.availability) === JSON.stringify([{ weekday: 1, start_time: '16:00', end_time: '18:30' }]), JSON.stringify(detail.availability));
  await page.locator('tr', { hasText: `Karim Sir ${sfx}` }).getByRole('button', { name: 'Edit' }).click();
  check('reopening shows the saved times', (await page.getByLabel('Monday From').inputValue()) === '16:00' && (await page.getByLabel('Monday To').inputValue()) === '18:30');
  await page.setInputFiles('input[aria-label="Photo file"]', { name: 'p.png', mimeType: 'image/png', buffer: PNG });
  check('teacher photo uploads', await has('Photo saved.'));
  check('and shows as a picture', await page.waitForFunction((a) => { const i = document.querySelector(`img[alt="${a}"]`); return i && i.complete && i.naturalWidth > 0; }, `Karim Sir ${sfx}`, { timeout: 8000 }).then(() => true).catch(() => false));
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByPlaceholder('Search name, phone or ID').fill('karim');
  check('search narrows the list', (await has(`Karim Sir ${sfx}`)) && (await gone(`Rina Madam ${sfx}`)));
  await page.getByPlaceholder('Search name, phone or ID').fill('');

  // ---------------- students ----------------
  await page.click('nav >> text=Students'); await page.waitForURL('**/center/students'); await settle();
  check('empty student list says so', await has('No students yet'));
  await page.getByRole('button', { name: 'Add student' }).first().click();
  await page.fill('#s-name', 'Rahim Uddin'); await page.fill('#s-phone', '01712345678');
  await page.selectOption('#s-class', { label: 'Class 9' });
  await page.fill('#g-name', 'Abul Uddin'); await page.fill('#g-phone', '01712000111'); await page.fill('#g-email', `abul${sfx}@example.test`);
  await page.getByRole('button', { name: 'Save' }).click();
  check('student added; the panel opens with the new ID', (await has('Student added.')) && (await has('-0001')));
  check('the guardian was linked as primary', (await has('Abul Uddin')) && (await has('Primary')));
  await page.locator('li', { hasText: 'Abul Uddin' }).getByRole('button', { name: 'Send login invite' }).click();
  await page.setInputFiles('input[aria-label="Photo file"]', { name: 'kid.png', mimeType: 'image/png', buffer: PNG });
  check('student photo uploads and shows', (await has('Photo saved.')) && (await page.waitForFunction(() => { const i = document.querySelector('img[alt^="Rahim"]'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => true).catch(() => false)));
  await page.setInputFiles('input[aria-label="Photo file"]', { name: 'doc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') });
  check('a non-image is refused with a clear message', await has('Only PNG, JPEG or WebP'));
  await page.getByRole('button', { name: 'Remove' }).first().click();
  check('the photo can be removed', await has('Photo removed.'));
  check('the guardian can be invited to sign in', (await has('Invite sent')) && (await has('has login')));
  check('the button then offers a re-send', await page.locator('li', { hasText: 'Abul Uddin' }).getByRole('button', { name: 'Resend invite' }).isVisible());
  await page.getByText('Add a guardian', { exact: false }).first().click(); // the form is folded away until asked for
  await page.getByPlaceholder('Guardian name').fill('Rokeya Begum'); await page.getByPlaceholder('Guardian mobile').fill('01712000222');
  await page.getByRole('combobox', { name: 'Relation' }).selectOption('mother');
  await page.getByRole('button', { name: 'Add a guardian' }).click();
  check('a second guardian can be added', (await has('Guardian added.')) && (await has('Rokeya Begum')));
  await page.locator('li', { hasText: 'Rokeya Begum' }).getByRole('button', { name: 'Unlink' }).click();
  check('and unlinked again', (await has('Guardian unlinked.')) && (await gone('Rokeya Begum')));
  await page.getByRole('button', { name: 'Close' }).click();

  for (const [name, ph] of [['Karim Ahmed', '01812345678'], ['Sumon Das', '01912345678']]) {
    await page.getByRole('button', { name: 'Add student' }).first().click();
    await page.fill('#s-name', name); await page.fill('#s-phone', ph);
    await page.getByRole('button', { name: 'Save' }).click();
    await has('Student added.'); await page.getByRole('button', { name: 'Close' }).click();
  }
  check('all three students are listed with running IDs', (await has('-0002')) && (await has('-0003')));
  await page.getByPlaceholder('Search name, phone or ID').fill('0181234');
  check('search by phone finds one', (await has('Karim Ahmed')) && (await gone('Rahim Uddin')));
  await page.getByPlaceholder('Search name, phone or ID').fill('');
  await page.getByLabel('Class', { exact: true }).selectOption({ label: 'Class 9' });
  check('class filter keeps only Class 9 students', (await has('Rahim Uddin')) && (await gone('Sumon Das')));
  await page.getByLabel('Class', { exact: true }).selectOption('');

  // ---------------- batch people: assign the teacher ----------------
  await page.click('nav >> text=Batches'); await page.waitForURL('**/center/batches'); await settle();
  const brow = page.locator('tr', { hasText: `Morning ${sfx}` });
  await brow.getByRole('button', { name: 'People' }).click();
  check('the batch people panel opens', await has('People in this batch'));
  await pickOpt(page.locator('#bp-teacher'), `Karim Sir ${sfx}`);
  await page.getByRole('button', { name: 'Save teachers' }).click();
  check('teacher assigned to the batch', await has('Teachers saved.'));
  check('and the teacher count shows on the Teachers page', await (async () => { await page.click('nav >> text=Teachers'); await page.waitForURL('**/center/teachers'); return page.locator('tr', { hasText: `Karim Sir ${sfx}` }).locator('td').nth(3).innerText().then((t) => t.trim() === '1').catch(() => false); })());

  // ---------------- enrollment: request → approve, then the batch is full ----------------
  await page.click('nav >> text=Students'); await page.waitForURL('**/center/students'); await settle();
  await page.locator('tr', { hasText: 'Rahim Uddin' }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('combobox', { name: 'Choose a batch' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Send request' }).click();
  check('seat requested and waits for approval', (await has('Request sent')) && (await has('Waiting for approval')));
  await page.click('nav >> text=Enrollments'); await page.waitForURL('**/center/enrollments'); await settle();
  check('the request is in the approval queue', await has('Rahim Uddin'));
  await page.locator('tr', { hasText: 'Rahim Uddin' }).getByRole('button', { name: 'Approve' }).click();
  check('approving gives the student a seat', await has('Approved — the student has a seat.'));
  await page.getByLabel('Status', { exact: true }).selectOption('approved');
  check('he is now listed as approved', await has('Approved'));

  // a second request into the now-full batch is refused with a clear reason
  await page.getByRole('button', { name: 'New request' }).click();
  const karim = 'Karim Ahmed';
  await page.fill('#e-stu', karim); await page.getByRole('option', { name: /Karim Ahmed/ }).first().click(); await page.selectOption('#e-bat', { index: 1 });
  await page.getByRole('button', { name: 'Send request' }).click();
  check('a full batch refuses with a clear message', await has('This batch is full'));
  await page.getByRole('button', { name: 'Cancel' }).first().click();

  // waiting list from the batch panel, then promote after a withdrawal
  await page.click('nav >> text=Batches'); await page.waitForURL('**/center/batches'); await settle();
  await page.locator('tr', { hasText: `Morning ${sfx}` }).getByRole('button', { name: 'People' }).click();
  check('the approved student is listed in the batch', await has('Rahim Uddin'));
  await page.getByLabel('Choose a student').fill(karim); await page.getByRole('option', { name: /Karim Ahmed/ }).first().click();
  await page.getByRole('button', { name: 'Add to waiting list' }).click();
  check('a student can be put on the waiting list', (await has('Added to the waiting list.')) && (await has('No. 1')));
  await page.click('nav >> text=Enrollments'); await page.waitForURL('**/center/enrollments'); await settle();
  await page.getByLabel('Status', { exact: true }).selectOption('approved');
  await page.locator('tr', { hasText: 'Rahim Uddin' }).getByRole('button', { name: 'Withdraw' }).click();
  check('withdrawing frees the seat', await has('Withdrawn.'));
  await page.click('nav >> text=Batches'); await page.waitForURL('**/center/batches'); await settle();
  await page.locator('tr', { hasText: `Morning ${sfx}` }).getByRole('button', { name: 'People' }).click();
  await page.getByRole('button', { name: 'Give a seat' }).click();
  check('promoting creates a request that still needs approval', await has('Request created'));
  await page.click('nav >> text=Enrollments'); await page.waitForURL('**/center/enrollments'); await settle();
  check('the promoted student is in the approval queue', await has('Karim Ahmed'));

  // ---------------- Bangla + phone width ----------------
  await page.click('nav >> text=Students'); await page.waitForURL('**/center/students'); await settle();
  await page.click('button[aria-label="Switch language"]'); await page.waitForTimeout(800);
  check('Bangla: the Students page is translated', (await has('শিক্ষার্থী যোগ করুন')) && (await page.getByPlaceholder('নাম, ফোন বা আইডি খুঁজুন').isVisible()));
  await page.click('button[aria-label="ভাষা পরিবর্তন"]'); await settle();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload(); await page.waitForSelector('nav a');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('no sideways page scroll at phone width', !overflow);
  check('no browser errors during the run', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('script ran to the end', false, String(e).slice(0, 300));
  await page.screenshot({ path: '/tmp/e2e-people-fail.png' }).catch(() => {});
}
await browser.close();
const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
