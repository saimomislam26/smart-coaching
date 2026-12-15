// Revenue and cash reports (M8): the demo center owner opens each report on Invoices & payments > Reports; the download writes an activity-log line.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. Nothing is created except log lines.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })).newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto('http://localhost:3100/login'); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  await pg.getByRole('tab', { name: 'Reports' }).click();
  const box = pg.locator('#more-reports'); await box.waitFor({ timeout: 10000 });
  await box.locator('#mr-from').fill(`${new Date().getFullYear()}-01-01`);
  for (const name of ['Revenue by batch', 'Revenue by subject', 'Cash summary']) {
    await box.getByRole('button', { name }).click();
    check(`${name} opens`, await pg.locator('#mr-result').getByText(name).first().waitFor({ timeout: 8000 }).then(() => true, () => false));
  }
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 10000 }), pg.locator('#mr-result').getByRole('button', { name: 'Excel' }).click()]);
  check('an Excel file downloads', dl.suggestedFilename().endsWith('.xlsx'), dl.suggestedFilename());
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
const bad = results.filter((r) => !r).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
