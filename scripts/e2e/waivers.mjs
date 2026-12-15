// Forgive requests (M6): the demo center owner asks to forgive part of an open invoice, sees the request, and cannot approve their own;
// then refuses it (a second person's approval is covered by the billing tests). Needs the Docker stack and demo data. Set CHROME to the browser's path.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const ADMIN = 'http://localhost:3100';
const answer = async (pg, reason) => { const d = pg.locator('dialog[open]'); await d.waitFor({ timeout: 8000 }); await d.locator('#dialog-reason').fill(reason); await d.locator('[data-dialog="confirm"]').click(); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message)); 
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  const see = (t) => pg.getByText(t).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  const ask = pg.getByRole('button', { name: 'Ask to forgive' }).first();
  check('an open invoice offers "Ask to forgive"', await ask.waitFor({ timeout: 8000 }).then(() => true, () => false));
  await ask.click(); await answer(pg, 'Family in hardship');
  check('the request is sent', await see('Request sent.'));
  await pg.getByRole('tab', { name: 'Forgive requests' }).click();
  check('it is waiting in the list', await see('Asks to forgive'));
  await pg.getByRole('button', { name: 'Approve' }).first().click();
  check('you cannot approve your own request', await see('Someone else has to decide your request.'));
  await pg.getByRole('button', { name: 'Refuse' }).first().click(); await answer(pg, 'Not this month');
  check('it can be refused', await see('Request refused.'));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
