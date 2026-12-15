// Promo codes (M6): the demo center owner creates a promo code on the Discounts tab; a family member sees the code box on the fees panel and gets a plain answer for a code that is not theirs (acceptance, expiry and limits are covered by the billing tests).
// Needs the Docker stack and demo data. Set CHROME to the browser's path. It removes the code it creates.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const api = async (p, o = {}, t) => { const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } }); const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; } return { s: r.status, b }; };
const code = `E2E${Date.now().toString(36).slice(-5).toUpperCase()}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const token = (await api('/auth/login', { method: 'POST', body: { identifier: '01700000001', password: 'Demo12345' } })).b.access_token;
try {
  const owner = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); const errors = []; owner.on('pageerror', (e) => errors.push(e.message));
  await owner.goto(`${ADMIN}/login`); await owner.fill('#id', '01700000001'); await owner.fill('#pw', 'Demo12345'); await owner.click('button[type=submit]'); await owner.waitForURL('**/center', { timeout: 20000 });
  await owner.click('nav >> text=Invoices & payments'); await owner.waitForURL('**/center/billing');
  await owner.getByRole('tab', { name: 'Discounts' }).click();
  await owner.fill('#dc-name', `E2E promo ${code}`); await owner.selectOption('#dc-kind', 'promo');
  await owner.fill('#dc-code', code); await owner.fill('#dc-max', '5'); await owner.fill('#dc-value', '10');
  await owner.getByRole('button', { name: 'Add' }).click();
  check('the promo code is listed with its use count', await owner.getByText(`Promo code: ${code} (0/5)`).first().waitFor({ timeout: 8000 }).then(() => true, () => false));

  const g = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage(); g.on('pageerror', (e) => errors.push(e.message));
  // the demo family (guardian@example.test) belongs to other centers, so a code made here is not theirs: the screen must say so in plain words
  await g.goto(`${WEB}/login`); await g.fill('#id', 'guardian@example.test'); await g.fill('#pw', 'Demo12345'); await g.click('button[type=submit]');
  await g.getByRole('button', { name: /Bright Future/ }).click(); await g.waitForURL('**/guardian', { timeout: 20000 }); await g.click('nav a[href="/guardian/fees"]');
  await g.locator('#promo-code').first().waitFor({ timeout: 20000 });
  await g.locator('#promo-code').first().fill(code); await g.getByRole('button', { name: 'Apply' }).first().click();
  check('a code from another center cannot be used, in plain words', await g.getByText('cannot be used').first().waitFor({ timeout: 8000 }).then(() => true, () => false));
  check('no sideways scroll on a phone', !(await g.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally {
  await browser.close();
  const list = (await api('/billing/discounts', {}, token)).b.data.filter((d) => d.promo_code === code);
  for (const d of list) { for (const s of d.students) await api(`/billing/discounts/${d.id}/students/${s.student_id}`, { method: 'DELETE' }, token); await api(`/billing/discounts/${d.id}`, { method: 'DELETE' }, token); }
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
