// Printable invoice (M6): the demo center owner opens an invoice as a clean page with its lines, totals and payments. Needs the Docker stack and demo data.
// Set CHROME to the browser's path.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const ADMIN = 'http://localhost:3100';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await ctx.addInitScript(() => { window.print = () => {}; });
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  const btn = pg.getByRole('button', { name: 'Print invoice' }).first();
  await btn.waitFor({ timeout: 8000 });
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 10000 }), btn.click()]);
  await popup.waitForLoadState();
  const html = await popup.content();
  check('a clean invoice page opens', /<h1>/.test(html) && /Invoice INV-/.test(html), html.slice(0, 120));
  check('it shows the student, the total and the balance', /Student:/.test(html) && /Total/.test(html) && /Balance due/.test(html));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
