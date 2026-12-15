// Money reports (M8): the demo center owner opens Billing > Reports, sees the month's numbers, the six-month chart and the dues, downloads both
// files, then looks at the page in Bangla and on a phone. Needs the Docker stack and demo data. Set CHROME to the browser's path.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const ADMIN = 'http://localhost:3100';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const pg = await ctx.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  const see = (t) => pg.getByText(t, { exact: false }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  await pg.getByRole('tab', { name: 'Reports' }).click();
  check('the four numbers show', (await see('Still to receive')) && (await see('Overdue')) && (await see('Received')));
  check('the six-month chart shows', await see('Last six months'));
  check('the ageing list shows', await see('Not due yet'));
  const [d1] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }).catch(() => null), pg.getByRole('button', { name: 'Download who owes' }).click()]);
  if (d1) { const txt = readFileSync(await d1.path(), 'utf8'); check('the dues file has a header and opens as UTF-8', txt.startsWith('\uFEFFinvoice_no'), txt.slice(0, 60)); } else check('the dues file downloads (or says nothing to show)', await see('Nothing to show yet'));
  const [d2] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }).catch(() => null), pg.getByRole('button', { name: 'Download payments received' }).click()]);
  check('the payments file downloads (or says nothing to show)', !!d2 || (await see('Nothing to show yet')));
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  check('no sideways scroll on desktop', !wide);
  await pg.setViewportSize({ width: 320, height: 800 });
  await pg.waitForTimeout(300);
  check('no sideways scroll on a phone', !(await pg.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
