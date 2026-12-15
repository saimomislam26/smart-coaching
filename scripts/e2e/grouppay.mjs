// One payment for several invoices (M6): the demo center owner takes one cash payment that covers two invoices of one student and prints a single receipt.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. It cancels what it creates.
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
for (const [d, a] of [[`E2E group A ${tag}`, '120'], [`E2E group B ${tag}`, '80']]) await api('/billing/invoices/one-off', { method: 'POST', body: { kind: 'custom', description: d, amount: a, due_date: due, student_ids: [student.id] } }, token);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.addInitScript(() => { window.print = () => {}; });
  const pg = await ctx.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(`${ADMIN}/login`); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.click('nav >> text=Invoices & payments'); await pg.waitForURL('**/center/billing');
  const see = (t) => pg.getByText(t).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  await pg.getByRole('tab', { name: 'Pay several' }).click();
  await pg.fill('#pm-search', student.name.slice(0, 4));
  await pg.getByRole('button', { name: new RegExp(student.name.slice(0, 4)) }).first().click();
  check('the student\'s open invoices are listed and ticked', await see(`E2E group A ${tag}`) && await see(`E2E group B ${tag}`));
  const boxes = pg.locator('ul input[type=checkbox]');
  const n = await boxes.count();
  for (let k = 0; k < n; k++) { const label = await boxes.nth(k).locator('xpath=ancestor::label').innerText(); if (!label.includes(`E2E group ${'A'}`) && !label.includes(`E2E group B`)) await boxes.nth(k).uncheck(); }
  check('the amount follows the ticked invoices', (await pg.inputValue('#pm-amount')) === '200.00', await pg.inputValue('#pm-amount'));
  await pg.getByRole('button', { name: 'Take payment' }).click();
  check('one payment covers both', await see('received across 2 invoice(s)'));
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 10000 }), pg.getByRole('button', { name: 'Print one receipt' }).click()]);
  await popup.waitForLoadState(); const html = await popup.content();
  check('one receipt lists both invoices', html.includes(`E2E group A ${tag}`) && html.includes(`E2E group B ${tag}`) && html.includes('৳200.00'));
  check('no script errors', errors.length === 0, errors.join('|'));
} finally {
  await browser.close();
  const pays = (await api('/billing/payments?status=completed&limit=20', {}, token)).b.data.filter((p) => p.group_id);
  for (const gid of [...new Set(pays.map((p) => p.group_id))].slice(0, 3)) await api(`/billing/payments/groups/${gid}/reverse`, { method: 'POST', body: { kind: 'mistake', reason: 'E2E clean-up' } }, token);
  const inv = (await api(`/billing/invoices?student_id=${student.id}&limit=100`, {}, token)).b.data.filter((i) => i.description?.startsWith('E2E group') && i.status !== 'void');
  for (const i of inv) await api(`/billing/invoices/${i.id}/void`, { method: 'POST', body: { reason: 'E2E clean-up' } }, token);
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
