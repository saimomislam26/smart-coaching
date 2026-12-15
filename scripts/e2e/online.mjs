// Online payment (M6): the owner connects the center's own SSLCommerz account, the guardian pays, fails and cancels on the payment page,
// and the owner records money returned. SSLCommerz is a stand-in served by this script, so billing must be started pointing at it:
//   (cd services/billing && SSLCZ_SANDBOX_URL=http://host.docker.internal:4599 docker compose --profile app up -d --build app)
// (afterwards run the same command without the variable). Throw-away "E2E People Online …" center (removed by cleanup.sh).
// Needs the Docker stack, docker (invite code) and playwright-core. Set CHROME to the browser's path.
import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200'; const PORT = 4599;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- the stand-in SSLCommerz
const sessions = new Map(); const paid = new Map();
const record = (tran) => ({ status: 'VALID', tran_id: tran, val_id: `VAL-${tran}`, amount: sessions.get(tran).total_amount, currency_amount: sessions.get(tran).total_amount, currency_type: 'BDT', risk_level: '0', bank_tran_id: `BANK-${tran}` });
const fake = createServer((req, res) => {
  let raw = ''; req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const q = Object.fromEntries(req.method === 'POST' ? new URLSearchParams(raw) : url.searchParams);
    const json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    const ok = q.store_id === 'goodstore' && q.store_passwd === 'goodpass';
    if (url.pathname === '/pay') {
      const s = sessions.get(q.tran);
      const form = (to, label, extra) => `<form method="post" action="${to}"><input type="hidden" name="tran_id" value="${q.tran}">${extra}<button>${label}</button></form>`;
      res.setHeader('content-type', 'text/html');
      return res.end(`<h1>Stand-in payment page</h1><p>${s.total_amount} BDT</p>${form(`/do?tran=${q.tran}`, 'Pay now', '')}${form(s.fail_url, 'Fail', '<input type="hidden" name="status" value="FAILED">')}${form(s.cancel_url, 'Cancel', '<input type="hidden" name="status" value="CANCELLED">')}`);
    }
    if (url.pathname === '/do') {                                    // the money is taken, then the browser is sent back with a form post
      paid.set(url.searchParams.get('tran'), true);
      const tran = url.searchParams.get('tran');
      res.setHeader('content-type', 'text/html');
      return res.end(`<form id="f" method="post" action="${sessions.get(tran).success_url}"><input type="hidden" name="tran_id" value="${tran}"><input type="hidden" name="val_id" value="VAL-${tran}"><input type="hidden" name="status" value="VALID"></form><script>document.getElementById('f').submit()</script>`);
    }
    if (url.pathname.endsWith('/api.php')) {
      if (!ok) return json({ status: 'FAILED', failedreason: 'Store Credential Error' });
      sessions.set(q.tran_id, q); return json({ status: 'SUCCESS', sessionkey: 'S1', GatewayPageURL: `http://localhost:${PORT}/pay?tran=${q.tran_id}` });
    }
    if (url.pathname.endsWith('/validationserverAPI.php')) { const tran = String(q.val_id).replace('VAL-', ''); return json(ok && paid.has(tran) ? record(tran) : { status: 'INVALID_TRANSACTION' }); }
    return json(ok ? { APIConnect: 'DONE', element: paid.has(q.tran_id) ? [record(q.tran_id)] : [] } : { APIConnect: 'FAILED' });
  });
});
await new Promise((r) => fake.listen(PORT, r));

// ---------------- setup through the API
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
const plat = must(await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } }), 'platform login').access_token;
const reg = must(await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People Online ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } }), 'register');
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
const plan = must(await api('/billing/fee-plans', { method: 'POST', body: { name: `Tuition ${sfx}`, model: 'monthly', amount: '1000', due_day: 10 } }, tk), 'fee plan');
await sleep(2500);
must(await api('/billing/fee-assignments', { method: 'POST', body: { fee_plan_id: plan.id, batch_id: batch.id } }, tk), 'assign');
must(await api('/billing/invoices/generate', { method: 'POST', body: { period: new Date().toISOString().slice(0, 7) } }, tk), 'invoices');

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const see = (pg, text) => pg.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const page = async (width = 1280) => { const c = await browser.newContext({ viewport: { width, height: 900 } }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => { errors.push(`browser dialog: ${d.message()}`); void d.dismiss(); }); return p; };

  const gp = await page(390);
  await gp.goto(`${WEB}/login`); await gp.fill('#id', mumMail); await gp.fill('#pw', GUA); await gp.click('button[type=submit]'); await gp.waitForURL('**/guardian', { timeout: 20000 });
  check('before the center connects, there is no online button', (await see(gp, `Tuition ${sfx}`)) && (await gp.getByRole('button', { name: /^Pay online/ }).count()) === 0);

  const ap = await page();
  await ap.goto(`${ADMIN}/login`); await ap.fill('#id', phone); await ap.fill('#pw', OWN); await ap.click('button[type=submit]'); await ap.waitForURL('**/center', { timeout: 20000 });
  await ap.click('nav >> text=Invoices & payments'); await ap.waitForURL('**/center/billing');
  await ap.getByRole('tab', { name: 'Online payment' }).click();
  check('test mode is warned about', await see(ap, 'Test mode: no real money moves'));
  await ap.fill('#gw-store', 'goodstore'); await ap.fill('#gw-pass', 'wrongpass'); await ap.getByRole('button', { name: 'Save and test connection' }).click();
  check('a wrong password is not switched on', (await see(ap, 'Saved, but not switched on.')) && (await see(ap, 'Online payment is off.')));
  await ap.fill('#gw-pass', 'goodpass'); await ap.getByRole('button', { name: 'Save and test connection' }).click();
  check('the right one connects', (await see(ap, 'Connected to SSLCommerz.')) && (await see(ap, 'Online payment is ON in test mode.')));
  check('the password is not shown again', (await ap.inputValue('#gw-pass')) === '');
  check('the notification address is shown', await see(ap, `/billing/online-payments/callback/${reg.tenant.id}/ipn`));
  if (process.env.SHOT) await ap.screenshot({ path: process.env.SHOT, fullPage: true });

  const payButton = () => gp.getByRole('button', { name: /^Pay online/ });
  const toPayPage = async () => { await payButton().click(); await gp.waitForURL(`http://localhost:${PORT}/pay**`, { timeout: 20000 }); };
  const back = () => gp.waitForURL(`${WEB}/guardian**`, { timeout: 20000 });
  await gp.reload(); await payButton().waitFor({ timeout: 15000 });
  check('the guardian now has the button, marked as test', await see(gp, 'Pay online ৳1000.00 (test)'));
  if (process.env.SHOT_WEB) await gp.screenshot({ path: process.env.SHOT_WEB, fullPage: true });

  await toPayPage();
  check('it opens the payment page with the amount', await see(gp, '1000.00 BDT'));
  await gp.getByRole('button', { name: 'Cancel' }).click(); await back();
  check('cancelling comes back and says so', await see(gp, 'You cancelled the payment.'));
  await toPayPage(); await gp.getByRole('button', { name: 'Fail' }).click(); await back();
  check('a failed payment says no money was recorded', await see(gp, 'The payment did not go through.'));
  check('and the invoice is still due', await see(gp, 'Pay online ৳1000.00'));

  await toPayPage(); await gp.getByRole('button', { name: 'Pay now' }).click(); await back();
  check('paying comes back signed in, with success', await see(gp, 'Payment received. Your receipt is below.'));
  check('the invoice is paid and the button is gone', (await see(gp, 'Paid')) && (await payButton().count()) === 0);
  await gp.getByRole('button', { name: /^Receipt RCT-/ }).click();
  check('the receipt says it was paid online', await gp.locator('.print-receipt').getByText('Online').first().waitFor({ timeout: 10000 }).then(() => true, () => false));

  await ap.reload(); await ap.getByRole('tab', { name: /To check/ }).click();
  check('the center sees the online payment', await see(ap, 'Online (SSLCommerz)'));
  check('it cannot be called a mistake, only money returned', (await ap.getByRole('button', { name: 'Entered by mistake' }).count()) === 0);
  await ap.getByRole('tab', { name: 'Online payment' }).click();
  await ap.getByRole('button', { name: 'Remove' }).click();
  await ap.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  check('the account can be removed, asked in the app\'s own box', await see(ap, 'Online payment is off.'));
  check('no script errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  fake.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
