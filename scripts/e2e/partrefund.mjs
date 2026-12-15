// Partial refunds (M6): the demo center owner takes a cash payment, gives part of it back from the Invoices & payments page, then the rest.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. It voids what it creates.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100';
const api = async (p, o = {}, t) => {
  const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
  const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; } return { s: r.status, b };
};
const token = (await api('/auth/login', { method: 'POST', body: { identifier: '01700000001', password: 'Demo12345' } })).b.access_token;
const student = (await api('/students?status=active&limit=1', {}, token)).b.data[0];
const tag = Date.now().toString(36).slice(-4); const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
await api('/billing/invoices/one-off', { method: 'POST', body: { kind: 'custom', description: `E2E refund ${tag}`, amount: '500', due_date: due, student_ids: [student.id] } }, token);
const inv = (await api(`/billing/invoices?student_id=${student.id}&limit=100`, {}, token)).b.data.find((i) => i.description === `E2E refund ${tag}`);
const pay = (await api('/billing/payments', { method: 'POST', body: { invoice_id: inv.id, amount: '500', method: 'cash' } }, token)).b;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const pg = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  await pg.getByRole('tab', { name: /To check/ }).click();
  const mine = pg.locator('li', { hasText: inv.invoice_no }).first();
  await mine.getByRole('button', { name: 'Money returned' }).click();
  await pg.selectOption('#dialog-method', 'bkash'); await pg.fill('#dialog-amount', '120'); await pg.fill('#dialog-reason', 'Missed classes');
  await pg.getByRole('dialog').getByRole('button', { name: 'Money returned' }).click();
  check('part of the payment is shown as returned', await pg.locator('li', { hasText: inv.invoice_no }).first().getByText('Partly returned: ৳120.00').waitFor({ timeout: 8000 }).then(() => true, () => false));
  const after = (await api(`/billing/invoices/${inv.id}`, {}, token)).b;
  check('the invoice owes that amount again', after.balance === '120.00' && after.paid_total === '380.00', JSON.stringify([after.balance, after.paid_total]));
  await pg.locator('li', { hasText: inv.invoice_no }).first().getByRole('button', { name: 'Money returned' }).click();
  await pg.fill('#dialog-amount', '900'); await pg.fill('#dialog-reason', 'Too much');
  await pg.getByRole('dialog').getByRole('button', { name: 'Money returned' }).click();
  check('more than is left is refused in plain words', await pg.getByText('more than is left of this payment').first().waitFor({ timeout: 8000 }).then(() => true, () => false));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally {
  await browser.close();
  await api(`/billing/payments/${pay.id}/reverse`, { method: 'POST', body: { kind: 'refund', reason: 'E2E clean-up' } }, token);
  await api(`/billing/invoices/${inv.id}/void`, { method: 'POST', body: { reason: 'E2E clean-up' } }, token);
}
const bad = results.filter((r) => !r).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
