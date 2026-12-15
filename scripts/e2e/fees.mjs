// Fee plans (M6, task 6.2): the demo center owner creates a fee plan on the Fees page, adds a special price for a batch, checks the price
// of an enrolled student, edits and deletes the plan; then the page in Bangla and on a phone. Needs the Docker stack and the demo data
// (scripts/seed-demo.mjs). Set CHROME to the browser's path (default: Linux Google Chrome). It removes the plans it creates.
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
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100';
const api = async (p, o = {}, t) => {
  const send = () => fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
  let r = await send();
  for (let i = 0; i < 20 && r.status === 429; i++) { await new Promise((ok) => setTimeout(ok, 5000)); r = await send(); }   // sign-ins are limited per minute
  const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
  return { s: r.status, b };
};
const name = `E2E fee ${Date.now().toString(36).slice(-5)}`;
const token = (await api('/auth/login', { method: 'POST', body: { identifier: '01700000001', password: 'Demo12345' } })).b.access_token;
const enrollment = (await api('/enrollments?status=approved&limit=1', {}, token)).b.data[0];
if (!enrollment) throw new Error('no approved enrollment in the demo center: run scripts/seed-demo.mjs');

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await context.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  await autoConfirm(pg);
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Fees'); await pg.waitForURL('**/center/fees');
  const see = async (text) => pg.getByText(text).first().waitFor({ timeout: 8000 }).then(() => true, () => false);

  await pg.fill('#fp-name', name); await pg.fill('#fp-amount', '1000'); await pg.fill('#fp-due', '10'); await pg.click('form button[type=submit]');
  check('a fee plan is created', await see('Fee plan created.'));
  const row = pg.locator('tr', { hasText: name });
  check('it is listed with its amount', await row.getByText('৳1000.00').isVisible());

  await pg.fill('#fp-name', name); await pg.fill('#fp-amount', '5'); await pg.click('form button[type=submit]');
  check('the same name again is refused in plain words', await see('A fee plan with this name already exists.'));

  await row.getByRole('button', { name: 'Prices' }).click();
  await pg.selectOption('#fc-enrollment', enrollment.id);
  check('without a special price the plan amount applies', (await see('The plan amount applies.')) && (await see('৳1000.00')));

  await pg.selectOption('#fr-target', 'batch_id'); await pg.selectOption('#fr-value', enrollment.batch_id); await pg.fill('#fr-amount', '1250');
  await pg.getByRole('button', { name: 'Add price' }).click();
  await pg.getByRole('button', { name: 'Save prices' }).click();
  check('a batch price is saved', await see('Prices saved.'));
  await pg.selectOption('#fc-enrollment', ''); await pg.selectOption('#fc-enrollment', enrollment.id);
  check('the student in that batch now pays it', (await see('A special price applies.')) && (await see('৳1250.00')));

  await row.getByRole('button', { name: 'Edit' }).click(); await pg.selectOption('#fp-model', 'installment'); await pg.fill('#fp-amount', '9000'); await pg.click('form button[type=submit]');
  check('it can be changed to installments', await see('Fee plan updated.'));
  check('the list shows the new type', await row.getByText('In installments').isVisible());

  await context.addCookies([{ name: 'locale', value: 'bn', url: ADMIN }]); await pg.reload();
  check('the page works in Bangla', await see('নতুন ফি প্ল্যান'));
  await pg.setViewportSize({ width: 360, height: 800 });
  await see(name);
  check('on a phone the page does not scroll sideways', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  if (process.env.SHOT) { await context.addCookies([{ name: 'locale', value: 'en', url: ADMIN }]); await pg.setViewportSize({ width: 1280, height: 900 }); await pg.reload(); await see(name); await pg.locator('tr', { hasText: name }).getByRole('button', { name: 'Prices' }).click(); await pg.selectOption('#fc-enrollment', enrollment.id); await see('৳'); await pg.screenshot({ path: process.env.SHOT, fullPage: true }); }

  await context.addCookies([{ name: 'locale', value: 'en', url: ADMIN }]); await pg.setViewportSize({ width: 1280, height: 900 }); await pg.reload();
  await pg.locator('tr', { hasText: name }).getByRole('button', { name: 'Delete' }).click();
  check('it can be deleted', await see('Fee plan deleted.'));
  check('no script errors on the page', errors.length === 0, errors.join(' | '));
} finally {
  for (const p of (await api('/billing/fee-plans?limit=100', {}, token)).b.data.filter((p) => p.name === name)) await api(`/billing/fee-plans/${p.id}`, { method: 'DELETE' }, token);
  await browser.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
