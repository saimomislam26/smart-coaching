// Browser test of bulk import / bulk actions / export (M3, tasks 3.9–3.10) through the whole stack: upload a CSV with good and bad rows → background job
// progress → row-level report → download the problem rows; tick students → bulk status and bulk seat requests; export CSV; teacher import; Bangla; phone width.
// Uses a throw-away "E2E People …" center, removed by cleanup.sh. See README.md.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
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

const plat = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@smartcoaching.local', password: 'Admin12345' }) })).json();
const reg = await (await api('/tenants/register', { method: 'POST', body: JSON.stringify({ tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', starter_template: 'nctb', owner: { display_name: 'Owner', phone, password: 'Passw0rd!x' } }) })).json();
const id = reg.tenant?.id;
await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: '{}' }, plat.access_token);
const own = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: phone, password: 'Passw0rd!x' }) })).json();
const tk = own.access_token;
const cls = (await (await api('/classes?limit=200', {}, tk)).json()).data.find((c) => c.name === 'Class 9');
const maths = (await (await api('/subjects', { method: 'POST', body: JSON.stringify({ name: `Maths ${sfx}` }) }, tk)).json());
const batch = await (await api('/batches', { method: 'POST', body: JSON.stringify({ name: `Evening ${sfx}`, code: `EVE-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 50, subject_ids: [maths.id] }) }, tk)).json();
await api(`/batches/${batch.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'open' }) }, tk);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
await autoConfirm(page);
const has = async (t, timeout = 12000) => page.getByText(t, { exact: false }).first().waitFor({ timeout }).then(() => true).catch(() => false);
const settle = () => page.waitForTimeout(1200);
const csv = (name, body) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(body, 'utf8') });

try {
  check('center registered and approved', !!id && !!tk, JSON.stringify(reg));
  await page.goto(`${BASE}/login`);
  await page.fill('#id', phone); await page.fill('#pw', 'Passw0rd!x');
  await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 });
  await page.waitForSelector('nav a'); await settle();

  // ---------------- import students
  await page.click('nav >> text=Students'); await page.waitForURL('**/center/students');
  await page.getByRole('button', { name: 'Import students' }).click();
  check('the import panel explains the file format', (await has('Excel (.xlsx)')) && (await has('guardian_phone')));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download template' }).click()]);
  const tpl = readFileSync(await dl.path(), 'utf8');
  check('the template downloads with the right columns', dl.suggestedFilename() === 'students-import-template.csv' && tpl.includes('name,phone,email,gender'), tpl.slice(0, 80));

  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('uploading without a file is explained', await has('Choose a CSV file first'));
  await page.setInputFiles('input[type=file]', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nope') });
  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('a file that is not a sheet is refused with a hint', await has('.xlsx or .csv'));
  await page.setInputFiles('input[type=file]', { name: 'broken.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('this is not a zip') });
  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('a broken Excel file is explained, nothing is queued', (await has('could not be read')) && ((await (await api('/import-jobs', {}, tk)).json()).data.length === 0));

  const rows = [
    'name,phone,class,guardian_name,guardian_phone,guardian_relation',
    `Import One ${sfx},01712300001,Class 9,Parent ${sfx},01712390001,father`,
    `করিম আমদানি ${sfx},01712300002,Class 9,,,`,
    `,01712300003,,,,`,
    `Bad Class ${sfx},01712300004,Class 99,,,`,
    `Import Two ${sfx},01712300005,class 9,Parent ${sfx},01712390001,father`,
  ].join('\n');
  await page.setInputFiles('input[type=file]', csv('students.csv', rows));
  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('the job finishes in the background', await has('Import finished.'));
  check('it reports 3 added and 2 problem rows', (await has('3 added')) || (await page.getByText('added').first().innerText()).includes('3'));
  check('each problem row is listed with its line number and reason', (await has('Row 4')) && (await has('Row 5')) && (await has('Class 99')));
  const [er] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the problem rows' }).click()]);
  const report = readFileSync(await er.path(), 'utf8');
  check('the problem rows download with an "error" column', report.includes(',error') && report.includes('Bad Class') && !report.includes('Import One'), report.slice(0, 200));
  check('the students list already shows the imported people (Bangla name too)', (await has(`Import One ${sfx}`)) && (await has(`করিম আমদানি ${sfx}`)));
  // ---- the same import from a real Excel workbook (numeric phones lose their leading zero in Excel; dates are real dates; empty rows and other sheets are skipped)
  await page.getByRole('button', { name: 'Import another file' }).click();
  await page.setInputFiles('input[type=file]', 'fixtures/students.xlsx');
  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('an .xlsx file imports too (2 added, the bad class is reported)', (await has('Import finished.')) && (await has('Class 99')));
  const xl = (await (await api('/students?limit=50', {}, tk)).json()).data.filter((x) => x.name.startsWith('Excel') || x.name.startsWith('এক্সেল'));
  const one = xl.find((x) => x.name === 'Excel One');
  check('Excel numbers became real phone numbers and dates', one?.phone === '+8801712300101' && (await (await api(`/students/${one.id}`, {}, tk)).json()).date_of_birth === '2010-05-01' && xl.some((x) => x.name === 'এক্সেল দুই'), JSON.stringify(xl.map((x) => [x.name, x.phone])));
  check('siblings share one guardian (one "Parent" in the guardians API)', (await (await api('/guardians?limit=100', {}, tk)).json()).data.filter((g) => g.name === `Parent ${sfx}`).length === 1);

  // ---------------- bulk actions
  await page.getByRole('button', { name: 'Close' }).first().click();
  await page.getByLabel(`Select Import One ${sfx}`).check();
  await page.getByLabel(`Select Import Two ${sfx}`).check();
  check('ticking students opens the bulk bar', await has('2 selected'));
  await page.getByRole('combobox', { name: 'Request a seat in' }).selectOption({ label: `Evening ${sfx} (EVE-${sfx.toUpperCase()})` });
  await page.getByRole('button', { name: 'Request seats' }).click();
  check('bulk seat requests are made (2 done)', (await has('2 done')) || (await page.getByRole('status').innerText()).includes('2'));
  await page.getByRole('button', { name: 'Request seats' }).click();
  check('asking again lists each student with the reason', (await has('0 done')) && (await has(`Import One ${sfx}`)));
  await page.getByRole('combobox', { name: 'Set status' }).selectOption('inactive');
  await page.getByRole('button', { name: 'Apply' }).click();
  check('bulk status change applies', await has('2 done'));
  await page.getByRole('button', { name: 'Clear selection' }).click();
  check('the students are inactive now', await page.locator('td', { hasText: 'Inactive' }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  const enr = (await (await api('/enrollments?limit=100', {}, tk)).json()).data;
  check('and their pending requests were cancelled', enr.length === 2 && enr.every((e) => e.status === 'cancelled'), JSON.stringify(enr.map((e) => e.status)));

  // ---------------- export
  const [ex] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const out = readFileSync(await ex.path(), 'utf8');
  check('export downloads a CSV with the students and their guardian', ex.suggestedFilename() === 'students.csv' && out.includes(`Import One ${sfx}`) && out.includes(`Parent ${sfx}`) && out.includes('করিম আমদানি'), out.slice(0, 300));
  check('and the page confirms the audit trail', await has('audit trail'));
  const audit = (await (await api('/import-jobs', {}, tk)).json()).data;
  check('the job history lists both imports', audit.length === 2 && audit.every((j) => j.status === 'done') && audit.map((j) => j.created_count).sort().join() === '2,3');

  // ---------------- teachers
  await page.click('nav >> text=Teachers'); await page.waitForURL('**/center/teachers');
  await page.getByRole('button', { name: 'Import teachers' }).click();
  await page.setInputFiles('input[type=file]', csv('teachers.csv', `name,phone,subjects,employment_type\nImported Sir ${sfx},01812300001,Maths ${sfx},part_time\nUnknown Subject ${sfx},01812300002,Chemistry 9,`));
  await page.getByRole('button', { name: 'Upload and import' }).click();
  check('teacher import finishes with its own report', (await has('Import finished.')) && (await has('Chemistry 9')));
  check('the imported teacher is listed with the subject', (await has(`Imported Sir ${sfx}`)) && (await has(`Maths ${sfx}`)));
  const [tx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  check('teachers export too', readFileSync(await tx.path(), 'utf8').includes(`Imported Sir ${sfx}`));

  // ---------------- Bangla + phone width
  await page.click('nav >> text=Students').catch(() => undefined);
  await page.goto(`${BASE}/center/students`); await page.waitForSelector('nav a'); await settle();
  await page.click('button[aria-label="Switch language"]').catch(async () => { await page.getByRole('button', { name: /ভাষা|language/i }).first().click(); });
  await page.waitForTimeout(800);
  check('Bangla: the import and export buttons are translated', (await has('শিক্ষার্থী ইমপোর্ট')) && (await has('CSV এক্সপোর্ট')));
  await page.setViewportSize({ width: 375, height: 800 }); await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('no sideways page scroll at phone width', !overflow);
  check('no browser errors during the run', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('script ran to the end', false, String(e).split('\n')[0]);
  await page.screenshot({ path: 'shot-bulk-fail.png' }).catch(() => undefined);
} finally {
  await browser.close();
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
