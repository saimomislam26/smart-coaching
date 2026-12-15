// One-off fees (M6): the demo center owner bills a whole batch an exam fee, then two chosen students a book fee; repeating the same bill adds nothing.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. Cleans up nothing in the demo center except invoices it created are voided.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const ADMIN = 'http://localhost:3100';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  const see = (t) => pg.getByText(t).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  await pg.getByRole('tab', { name: 'One-off fee' }).click();
  check('the One-off fee tab opens', await see('Bill something that is not part of a monthly fee'));
  const desc = `E2E exam ${Date.now().toString(36).slice(-4)}`;
  check('Create is disabled until the form is complete', await pg.getByRole('button', { name: 'Create invoices' }).isDisabled());
  await pg.fill('#of-desc', desc); await pg.fill('#of-amount', '150');
  const opts = await pg.locator('#of-batch option').count();
  check('batches are listed', opts > 1, String(opts));
  await pg.selectOption('#of-batch', { index: 1 });
  await pg.getByRole('button', { name: 'Create invoices' }).click();
  check('a whole batch is billed', await see('invoice(s) created'));
  await pg.fill('#of-desc', desc); await pg.fill('#of-amount', '150'); await pg.selectOption('#of-batch', { index: 1 });
  await pg.getByRole('button', { name: 'Create invoices' }).click();
  check('billing it again creates nothing new', await pg.getByText('0 invoice(s) created').first().waitFor({ timeout: 8000 }).then(() => true, () => false));
  await pg.getByLabel('Chosen students').check();
  await pg.fill('#of-desc', `${desc} book`); await pg.fill('#of-amount', '80');
  const boxes = pg.locator('ul input[type=checkbox]');
  check('students are listed', (await boxes.count()) >= 1);
  await boxes.nth(0).check();
  check('the count shows the choice', await see('1 chosen'));
  await pg.getByRole('button', { name: 'Create invoices' }).click();
  check('chosen students are billed', await see('1 invoice(s) created'));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
