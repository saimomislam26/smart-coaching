// Billing (M6): the owner sets where to pay, puts a fee on a batch and creates invoices; the guardian sees the due, reports a bKash
// payment; the owner approves it; the guardian gets the receipt; the owner takes cash at the counter, takes it back, gives a discount,
// runs late fees and forgives them; a new student of the batch gets the fee; the family is told and the activity log has the lines. Throw-away "E2E People Bill …" center
// (removed by cleanup.sh). Needs the Docker stack, docker (invite code) and playwright-core. Set CHROME to the browser's path.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A PickSelect (teacher / batch drop-down) loads only the first 20 names: type the name in its search box, then choose it.
const pickOpt = async (sel, label) => { await sel.locator('xpath=preceding-sibling::input').fill(label.slice(0, 14)); const o = sel.locator('option', { hasText: label }).first(); await o.waitFor({ state: 'attached', timeout: 10000 }); await sel.selectOption(await o.getAttribute('value')); };   // (batch options read "Name (CODE)", so choose by value)
const api = async (p, o = {}, t) => {
  for (let i = 0; i < 20; i++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429) { await sleep(5000); continue; }
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('rate limited');
};
const must = (r, what) => { if (r.s >= 300) throw new Error(`${what}: HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`); return r.b; };
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`; const OWN = 'Owner12345x', GUA = 'Guardian12345x';
const mumMail = `mum${sfx}@example.test`;
async function codeSince(since) {
  for (let i = 0; i < 40; i++) {
    const out = execSync(`docker logs sc-notify-app-1 --since ${since}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    for (const l of out.split('\n').filter((x) => x.includes('email.skipped_reserved_address')).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m) return m[1]; }
    await sleep(750);
  }
  return null;
}

// ---------------- setup through the API
const plat = must(await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } }), 'platform login').access_token;
const reg = must(await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People Bill ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } }), 'register');
must(await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat), 'approve');
const tk = must(await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } }), 'owner login').access_token;
const maths = must(await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk), 'subject');
const cls = must(await api('/classes', { method: 'POST', body: { name: `Class 9 ${sfx}` } }, tk), 'class');
const batch = must(await api('/batches', { method: 'POST', body: { name: `Evening ${sfx}`, code: `EVE-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 30, subject_ids: [maths.id] } }, tk), 'batch');
must(await api(`/batches/${batch.id}/status`, { method: 'POST', body: { status: 'open' } }, tk), 'open batch');
const kid = must(await api('/students', { method: 'POST', body: { name: `Anika ${sfx}`, class_id: cls.id, guardian: { name: `Mum ${sfx}`, relation: 'mother' } } }, tk), 'student');
const mum = kid.guardians[0];
must(await api(`/guardians/${mum.id}`, { method: 'PATCH', body: { email: mumMail } }, tk), 'guardian email');
const en = must(await api('/enrollments', { method: 'POST', body: { student_id: kid.id, batch_id: batch.id } }, tk), 'enroll');
must(await api(`/enrollments/${en.id}/approve`, { method: 'POST', body: {} }, tk), 'approve enrollment');
const since = new Date(Date.now() - 1000).toISOString();
must(await api(`/guardians/${mum.id}/invite`, { method: 'POST', body: {} }, tk), 'invite');
must(await api('/auth/invite/accept', { method: 'POST', body: { identifier: mumMail, otp: await codeSince(since), password: GUA, tenant_slug: reg.tenant.slug } }), 'accept invite');
must(await api('/billing/fee-plans', { method: 'POST', body: { name: `Tuition ${sfx}`, model: 'monthly', amount: '1000', due_day: 10 } }, tk), 'fee plan');
await sleep(2500);                                                   // billing receives the student and enrollment events

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const see = (pg, text) => pg.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const page = async (width = 1280) => { const c = await browser.newContext({ viewport: { width, height: 900 } }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => { errors.push(`browser dialog: ${d.message()}`); void d.dismiss(); }); return p; };

  const ap = await page();
  await ap.goto(`${ADMIN}/login`); await ap.fill('#id', phone); await ap.fill('#pw', OWN); await ap.click('button[type=submit]'); await ap.waitForURL('**/center', { timeout: 20000 });
  await ap.click('nav >> text=Invoices & payments'); await ap.waitForURL('**/center/billing');
  await ap.getByRole('tab', { name: 'Where to pay' }).click();
  await ap.fill('#acc-bkash', '01711000000'); await ap.fill('#acc-instructions', 'Write the student ID'); await ap.getByRole('button', { name: 'Save' }).click();
  check('the center saves where to pay', await see(ap, 'Saved.'));

  await ap.getByRole('tab', { name: 'Who pays' }).click();
  await ap.locator('#as-plan option', { hasText: `Tuition ${sfx}` }).waitFor({ state: 'attached' }); await ap.selectOption('#as-plan', { label: `Tuition ${sfx}` });
  await pickOpt(ap.locator('#as-batch'), `Evening ${sfx}`);
  await ap.getByRole('button', { name: 'Add to batch' }).click();
  check('a fee is put on the batch', await see(ap, '1 student(s) added'));

  await ap.getByRole('tab', { name: 'Invoices' }).click();
  await ap.getByRole('button', { name: 'Create invoices' }).click();
  check('invoices are created', await see(ap, '1 invoice(s) created'));
  check('the invoice is listed with what is due', (await see(ap, `Anika ${sfx}`)) && (await see(ap, '৳1000.00')));
  await ap.getByRole('button', { name: 'Create invoices' }).click();
  check('running it again bills nothing twice', await see(ap, '0 invoice(s) created, 1 already there.'));

  const gp = await page(390);
  await gp.goto(`${WEB}/login`); await gp.fill('#id', mumMail); await gp.fill('#pw', GUA); await gp.click('button[type=submit]'); await gp.waitForURL('**/guardian', { timeout: 20000 }); await gp.click('nav a[href="/guardian/fees"]');
  check('the guardian sees the fee of their child', (await see(gp, `Tuition ${sfx}`)) && (await see(gp, '৳1000.00')));
  await gp.getByRole('button', { name: 'I have sent the money' }).click();
  check('and where to send the money', (await see(gp, '01711000000')) && (await see(gp, 'Write the student ID')));
  await gp.fill('#fee-ref', `TRX${sfx}`); await gp.getByRole('button', { name: 'Submit' }).click();
  check('the guardian reports the payment', await see(gp, 'Submitted. The center will check it'));
  check('it is shown as being checked, not paid', await see(gp, 'Being checked by the center'));
  check('the portal fits a phone', await gp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

  await ap.reload(); await ap.getByRole('tab', { name: /To check/ }).click();
  check('the center sees it with the transaction id', await see(ap, `TRX${sfx}`.toUpperCase()));
  await ap.getByRole('button', { name: 'Approve' }).click();
  check('the center approves it', await see(ap, 'Payment received.'));
  check('and gets its receipt to print at once', (await see(ap, 'Print / save as PDF')) && (await ap.locator('.print-receipt').getByText(`TRX${sfx}`.toUpperCase()).isVisible()));
  await ap.getByRole('button', { name: 'Close' }).click();

  await gp.reload();
  check('the guardian now sees it accepted and paid', (await see(gp, 'Accepted')) && (await see(gp, 'Paid')));
  await gp.getByRole('button', { name: /^Receipt RCT-/ }).click();
  check('and can open the receipt', await see(gp, 'Print / save as PDF'));
  check('the receipt names the center', await gp.locator('.print-receipt').getByText(`E2E People Bill ${sfx}`).isVisible());
  if (process.env.SHOT_WEB) await gp.screenshot({ path: process.env.SHOT_WEB, fullPage: true });

  await ap.getByRole('tab', { name: 'Invoices' }).click();
  await ap.fill('#bill-period', '2027-01'); await ap.getByRole('button', { name: 'Create invoices' }).click(); await see(ap, '1 invoice(s) created');
  await ap.getByRole('button', { name: 'Take payment' }).click(); await ap.fill('#pay-amount', '400'); await ap.getByRole('button', { name: 'Save payment' }).click();
  check('cash at the counter gives a receipt', (await see(ap, 'Payment received.')) && (await see(ap, 'Print / save as PDF')));
  check('with the center name on it', await ap.locator('.print-receipt').getByText(`E2E People Bill ${sfx}`).isVisible());
  check('the rest stays due', await see(ap, 'still due ৳600.00'));

  // ---- a payment entered by mistake
  await ap.getByRole('button', { name: 'Close' }).click();
  await ap.getByRole('tab', { name: /To check/ }).click();
  await ap.getByRole('button', { name: 'Entered by mistake' }).first().click();
  const box = ap.getByRole('dialog');
  check('the reason is asked in the app\'s own box', await box.getByText('Why was this payment a mistake?').isVisible());
  if (process.env.SHOT_DIALOG) await ap.screenshot({ path: process.env.SHOT_DIALOG });
  await box.getByRole('button', { name: 'Close' }).click();
  check('closing it changes nothing', (await box.count()) === 0 && (await ap.getByText('Cancelled (mistake)').count()) === 0);
  await ap.getByRole('button', { name: 'Entered by mistake' }).first().click();
  await ap.fill('#dialog-reason', 'checked'); await box.getByRole('button', { name: 'Entered by mistake' }).click();
  check('a mistaken payment can be taken back', await see(ap, 'Payment taken back.'));
  check('and is marked in the history', await see(ap, 'Cancelled (mistake)'));
  await ap.getByRole('tab', { name: 'Invoices' }).click();
  check('the invoice is due again', await see(ap, 'still due ৳1000.00'));

  // ---- discount
  await ap.getByRole('tab', { name: 'Discounts' }).click();
  await ap.fill('#dc-name', `Merit ${sfx}`); await ap.fill('#dc-value', '10'); await ap.getByRole('button', { name: 'Add' }).click();
  const give = ap.locator('select[aria-label="Give to a student…"]');
  await give.locator('option', { hasText: `Anika ${sfx}` }).waitFor({ state: 'attached' });
  await give.selectOption(kid.id);
  check('a discount is created and given to a student', await ap.getByRole('button', { name: `Remove Anika ${sfx}` }).waitFor({ timeout: 10000 }).then(() => true, () => false));
  await ap.getByRole('tab', { name: 'Invoices' }).click();
  await ap.fill('#bill-period', '2027-02'); await ap.getByRole('button', { name: 'Create invoices' }).click();
  check('the next invoice carries the discount', (await see(ap, 'Discount: ৳100.00')) && (await see(ap, 'still due ৳900.00')));

  // ---- late fee and forgiving it (the plan gets a late fee; one invoice of this throw-away center is dated into the past)
  const plans = must(await api('/billing/fee-plans', {}, tk), 'plans').data;
  must(await api(`/billing/fee-plans/${plans[0].id}`, { method: 'PATCH', body: { late_fee_type: 'flat', late_fee_value: '50' } }, tk), 'late fee on the plan');
  execSync(`docker exec sc-billing-db-1 psql -U postgres -d billing -c "UPDATE invoices SET due_date = date '2026-11-01' WHERE tenant_id='${reg.tenant.id}' AND period_start = date '2027-01-01'"`);
  await ap.getByRole('tab', { name: 'Automatic' }).click();
  await ap.getByRole('button', { name: 'Run now' }).click();
  check('running the hourly work adds the late fee and warns once', await see(ap, '1 late fee(s) added, 1 overdue message(s) sent.'));
  await ap.check('#auto-on'); await ap.fill('#auto-day', '1'); await ap.getByRole('button', { name: 'Save' }).click();
  check('automatic invoices can be switched on', await see(ap, 'Saved.'));
  await ap.getByRole('tab', { name: 'Invoices' }).click();
  check('the late fee shows on the invoice', await see(ap, 'Late fee: ৳50.00'));
  await ap.locator('tr', { hasText: 'Late fee: ৳50.00' }).getByRole('button', { name: 'Forgive', exact: true }).click();
  await ap.fill('#dialog-amount', '50'); await ap.fill('#dialog-reason', 'checked'); await ap.getByRole('dialog').getByRole('button', { name: 'Forgive' }).click();
  check('it can be forgiven', (await see(ap, 'Amount forgiven.')) && (await see(ap, 'Forgiven: ৳50.00')));

  // ---- a student who joins later
  const late = must(await api('/students', { method: 'POST', body: { name: `Rafi ${sfx}`, class_id: cls.id } }, tk), 'second student');
  const en2 = must(await api('/enrollments', { method: 'POST', body: { student_id: late.id, batch_id: batch.id } }, tk), 'enroll 2');
  must(await api(`/enrollments/${en2.id}/approve`, { method: 'POST', body: {} }, tk), 'approve enrollment 2');
  await sleep(3000);
  await ap.getByRole('tab', { name: 'Who pays' }).click();
  check('a student who joins the batch later gets the fee by itself', await see(ap, `Rafi ${sfx}`));

  // ---- the family is told, in the portal too
  await sleep(3000);
  const gt = must(await api('/auth/login', { method: 'POST', body: { identifier: mumMail, password: GUA } }), 'guardian login').access_token;
  const kinds = new Set(must(await api('/notify/notifications?limit=50', {}, gt), 'inbox').data.map((n) => n.kind));
  check('the guardian was told about the invoice, the payment, the take-back and the overdue fee', ['fees.invoiced', 'fees.paid', 'fees.reversed', 'fees.overdue'].every((k) => kinds.has(k)), [...kinds].join(','));
  await gp.reload();
  check('the portal shows the discount and the cancelled payment', (await see(gp, 'Discount: ৳100.00')) && (await see(gp, 'Cancelled by the center')));
  const log = must(await api('/audit-log?limit=100', {}, tk), 'audit').data.map((l) => l.action);
  check('money actions are in the activity log', ['fees.payment.accepted', 'fees.payment.cancelled', 'fees.invoice.waived', 'fees.discount.given'].every((a) => log.includes(a)), log.join(','));
  if (process.env.SHOT) await ap.screenshot({ path: process.env.SHOT, fullPage: true });
  check('no script errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
