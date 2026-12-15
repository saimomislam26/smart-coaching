// Plans: what the owner sees and what is enforced (Basic center → plan card with usage + included abilities → a gated ability explains itself → upgrade opens it).
// Uses a throw-away "E2E People …" center (removed by cleanup.sh). Needs the platform admin (dev default) to change the plan. See README.md.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const BASE = 'http://localhost:3100';
const api = async (p, o = {}, t) => { const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } }); const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; } return { s: r.status, b }; };
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', plan_code: 'basic', owner: { display_name: 'Owner', phone, email: `o${sfx}@example.test`, password: 'Passw0rd!x' } } })).b;
const id = reg.tenant?.id;
await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: {} }, plat.access_token);
const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: 'Passw0rd!x' } })).b.access_token;
check('a Basic center is registered and approved', reg.tenant?.plan_code === 'basic' && !!tk, JSON.stringify(reg).slice(0, 200));
for (const nm of ['Plan Kid One', 'Plan Kid Two']) await api('/students', { method: 'POST', body: { name: nm } }, tk);
await api('/teachers', { method: 'POST', body: { name: 'Plan Teacher' } }, tk);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
const has = (t, ms = 10000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
try {
  await page.goto(`${BASE}/login`); await page.fill('#id', phone); await page.fill('#pw', 'Passw0rd!x'); await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 }); await page.waitForSelector('nav a');
  check('the overview shows the plan with its price', (await has('Your plan:')) && (await has('Basic')) && (await has('৳500 per 30 days')));
  check('usage against the limits (2 / 100 students, 1 / 5 teachers, 1 / 1 branch)', (await has('2 / 100')) && (await has('1 / 5')) && (await has('1 / 1')));
  check('what is included and what is not', (await has('Parent, student and teacher logins')) && (await page.locator('li', { hasText: 'CSV export' }).first().innerText()).includes('—') && (await page.locator('li', { hasText: 'Parent, student' }).first().innerText()).includes('✓'));
  await page.click('nav >> text=Students'); await page.waitForURL('**/center/students');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  check('a gated ability explains itself (not a blank failure)', await has('does not include CSV export'));
  check('and names the plan that has it', await has('available from the Standard plan'));
  // upgrade by the platform team → opens at once
  const up = await api(`/platform/tenants/${id}/plan`, { method: 'PUT', body: { plan_code: 'standard' } }, plat.access_token);
  check('the platform team moves the center to Standard', up.s === 200, JSON.stringify(up));
  await page.reload(); await page.waitForSelector('nav a');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  check('export works after the upgrade', await has('File downloaded') );
  await page.goto(`${BASE}/center`); await page.waitForSelector('nav a');
  check('the plan card now says Standard with the new numbers and abilities', (await has('Standard')) && (await has('2 / 400')) && (await page.locator('li', { hasText: 'CSV export' }).first().innerText()).includes('✓'));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
