// Price check (M6): the demo center owner looks up what a student pays this month, on the Discounts tab.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. Nothing is created.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const ADMIN = 'http://localhost:3100';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  await pg.getByRole('tab', { name: 'Discounts' }).click();
  await pg.fill('#pv-search', 'an');
  await pg.locator('ul button').first().click();
  check('the price check shows a total', await pg.locator('#pv-result').getByText('To pay').waitFor({ timeout: 8000 }).then(() => true, () => false));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
const bad = results.filter((r) => !r).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
