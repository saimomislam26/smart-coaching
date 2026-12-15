// A center renews its plan by paying the platform on SSLCommerz (the platform's own account). SSLCommerz is a stand-in served by this script, so
// core must be started pointing at it, with the platform store set to goodstore / goodpass:
//   in services/core/.env:  PLATFORM_SSLCZ_STORE_ID=goodstore  PLATFORM_SSLCZ_STORE_PASSWORD=goodpass
//   (cd services/core && SSLCZ_SANDBOX_URL=http://host.docker.internal:4598 docker compose --profile app up -d --build app)
// Afterwards empty both values again and start core without the variable. Throw-away "E2E People Plan …" center (removed by cleanup.sh).
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const ADMIN = 'http://localhost:3100'; const PORT = 4598;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sessions = new Map(); const paid = new Set();
const record = (t) => ({ status: 'VALID', tran_id: t, val_id: `VAL-${t}`, currency_amount: sessions.get(t).total_amount, currency_type: 'BDT', risk_level: '0', bank_tran_id: `B-${t}` });
const fake = createServer((req, res) => {
  let raw = ''; req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x'); const q = Object.fromEntries(req.method === 'POST' ? new URLSearchParams(raw) : url.searchParams);
    const json = (b) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(b)); };
    const ok = q.store_id === 'goodstore' && q.store_passwd === 'goodpass';
    if (url.pathname === '/pay') {
      const s = sessions.get(q.tran); const f = (to, label, extra) => `<form method="post" action="${to}"><input type="hidden" name="tran_id" value="${q.tran}">${extra}<button>${label}</button></form>`;
      res.setHeader('content-type', 'text/html');
      return res.end(`<h1>Stand-in payment page</h1><p>${s.total_amount} BDT</p>${f(`/do?tran=${q.tran}`, 'Pay now', '')}${f(s.fail_url, 'Fail', '')}${f(s.cancel_url, 'Cancel', '')}`);
    }
    if (url.pathname === '/do') { const t = url.searchParams.get('tran'); paid.add(t); res.setHeader('content-type', 'text/html'); return res.end(`<form id="f" method="post" action="${sessions.get(t).success_url}"><input type="hidden" name="tran_id" value="${t}"><input type="hidden" name="val_id" value="VAL-${t}"></form><script>f.submit()</script>`); }
    if (url.pathname.endsWith('/api.php')) { if (!ok) return json({ status: 'FAILED' }); sessions.set(q.tran_id, q); return json({ status: 'SUCCESS', sessionkey: 'S', GatewayPageURL: `http://localhost:${PORT}/pay?tran=${q.tran_id}` }); }
    if (url.pathname.endsWith('/validationserverAPI.php')) { const t = String(q.val_id).replace('VAL-', ''); return json(ok && paid.has(t) ? record(t) : { status: 'INVALID_TRANSACTION' }); }
    return json({ APIConnect: ok ? 'DONE' : 'FAILED', element: paid.has(q.tran_id) ? [record(q.tran_id)] : [] });
  });
});
await new Promise((r) => fake.listen(PORT, r));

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
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`; const OWN = 'Owner12345x';
const plat = must(await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } }), 'platform login').access_token;
const reg = must(await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People Plan ${sfx}`, default_locale: 'en', plan_code: 'basic', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } }), 'register');
must(await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat), 'approve');
const tk = must(await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } }), 'owner login').access_token;
const endsBefore = new Date(must(await api('/plan', {}, tk), 'plan').plan_expires_at).getTime();

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
try {
  const see = (pg, text) => pg.getByText(text).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message)); p.on('dialog', (d) => { errors.push(`browser dialog: ${d.message()}`); void d.dismiss(); });
  await p.goto(`${ADMIN}/login`); await p.fill('#id', phone); await p.fill('#pw', OWN); await p.click('button[type=submit]'); await p.waitForURL('**/center', { timeout: 20000 });
  const button = p.getByRole('button', { name: /^Renew for 30 days/ });
  await button.waitFor({ timeout: 15000 });
  check('the owner sees what renewing costs, marked as test', await see(p, 'Renew for 30 days · ৳500 (test)'));
  const go = async () => { await button.click(); await p.waitForURL(`http://localhost:${PORT}/pay**`, { timeout: 20000 }); };
  const home = () => p.waitForURL(`${ADMIN}/center**`, { timeout: 20000 });

  await go(); check('it opens the payment page with the plan price', await see(p, '500.00 BDT'));
  await p.getByRole('button', { name: 'Cancel' }).click(); await home();
  check('cancelling says so and charges nothing', (await see(p, 'You cancelled the payment.')) && new Date(must(await api('/plan', {}, tk), 'plan').plan_expires_at).getTime() === endsBefore);
  await go(); await p.getByRole('button', { name: 'Fail' }).click(); await home();
  check('a failed payment says nothing was charged', await see(p, 'The payment did not go through.'));
  await go(); await p.getByRole('button', { name: 'Pay now' }).click(); await home();
  check('paying comes back signed in, with success', await see(p, 'Payment received. Your plan is extended.'));
  const endsAfter = new Date(must(await api('/plan', {}, tk), 'plan').plan_expires_at).getTime();
  check('the plan runs 30 days longer', Math.abs((endsAfter - endsBefore) / 86_400_000 - 30) < 0.01, String((endsAfter - endsBefore) / 86_400_000));
  check('the payment is in the history', (await see(p, 'Plan payments')) && (await see(p, 'Paid')));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  check('no script errors', errors.length === 0, errors.join(' | '));
} finally { await browser.close(); fake.close(); }
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
