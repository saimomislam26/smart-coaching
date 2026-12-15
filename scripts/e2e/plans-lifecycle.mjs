// Real-stack check of the plan lifecycle + emails: sign up (paid plan) saves the end date → admin sees it → approval keeps it → owner sees the plan →
// reminder email → suspension at the exact moment (+ email) → blocked sign-in → reactivation rules → manual suspend.
// Needs: the Docker stack, fake-emailjs.mjs on :9098 wired into Notify (see README.md). Takes ~2 minutes.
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
const API = 'http://localhost:4100/api/v1';
const api = (p, o = {}, token) => fetch(API + p, { ...o, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mails = async () => (await fetch('http://localhost:9098/__sent')).json();
const waitMail = async (re, ms = 40000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = (await mails()).find((x) => re.test(x.subject)); if (m) return m; await sleep(1000); } return null; };
const sfx = Date.now().toString(36).slice(-5);
const phone = `0179${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, email = `owner${sfx}@example.test`;

await fetch('http://localhost:9098/__sent', { method: 'DELETE' });
const plat = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: 'admin@smartcoaching.local', password: 'Admin12345' }) })).json();
const P = plat.access_token;
const reg = await api('/tenants/register', { method: 'POST', body: JSON.stringify({ tenant_type: 'coaching_center', name: `Plan Life ${sfx}`, plan_code: 'premium', default_locale: 'en', owner: { display_name: 'Plan Owner', phone, email, password: 'Owner12345' } }) });
const regBody = await reg.json(); const id = regBody.tenant?.id;
check('premium sign-up accepted (dummy payment)', reg.status === 201 && regBody.tenant.plan_code === 'premium', JSON.stringify(regBody));
const detail = async () => (await api(`/platform/tenants/${id}`, {}, P)).json();
let d = await detail();
let savedEnd = d.plan_expires_at; const l0 = (new Date(savedEnd) - Date.now()) / 86400000;
check('sign-up saved the end date automatically (~30 days), even though the center is still pending', d.status === 'pending' && d.plan_code === 'premium' && l0 > 29.9 && l0 < 30.1 && d.plan_period_days === 30, JSON.stringify(d).slice(0, 200));
check('the sign-up response already carries the end date', regBody.tenant.plan_expires_at === savedEnd);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage(); await autoConfirm(page);
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
// Rotating refresh tokens: do not navigate away while the page's own session-restore call is still in flight (a replayed old token revokes the session).
const settle = (pg = page) => pg.waitForLoadState('networkidle').catch(() => {});
const has = (t, ms = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
try {
  // ---- platform admin approves in the UI
  await settle(); await page.goto('http://localhost:3100/login'); await page.fill('#id', 'admin@smartcoaching.local'); await page.fill('#pw', 'Admin12345'); await page.click('button[type=submit]');
  await page.waitForURL('**/platform'); await settle(); await page.goto(`http://localhost:3100/platform/centers/${id}`);
  check('the admin panel shows the saved end date and days left BEFORE approval', (await has('Plan ends')) && (await has('day(s) left')));
  await settle(); await page.goto('http://localhost:3100/platform/centers'); await page.fill('input[aria-label="Search name, code or phone"]', `Plan Life ${sfx}`);
  check('the centers list has a "Plan ends" column with this center\'s date', (await has('Plan ends')) && (await page.locator('tr', { hasText: `Plan Life ${sfx}` }).getByText('day(s) left').waitFor({ timeout: 6000 }).then(() => true).catch(() => false)));
  await settle(); await page.goto(`http://localhost:3100/platform/centers/${id}`);
  // the admin changes the end date by hand while the center is still pending
  const edited = new Date(Date.now() + 20 * 86400000); const zz = (n) => String(n).padStart(2, '0');
  await page.fill('input[type=datetime-local]', `${edited.getFullYear()}-${zz(edited.getMonth() + 1)}-${zz(edited.getDate())}T09:30`);
  await page.click('button:has-text("Save plan")');
  check('the admin can change the end date by hand before approval', await has('Plan updated.'));
  d = await detail(); const want = new Date(`${edited.getFullYear()}-${zz(edited.getMonth() + 1)}-${zz(edited.getDate())}T09:30`).getTime();
  check('…and the new exact date is what is stored', Math.abs(new Date(d.plan_expires_at).getTime() - want) < 60000 && d.status === 'pending', d.plan_expires_at);
  savedEnd = d.plan_expires_at;
  await page.click('button:has-text("Approve")');
  check('approving shows it active', await has('Done.'));
  d = await detail();
  check('approval KEPT the end date (the admin\'s edit)', d.status === 'active' && d.plan_expires_at === savedEnd, `${d.plan_expires_at} vs ${savedEnd}`);
  const approved = await waitMail(/approved/i, 30000);
  check('the owner is emailed "approved" (through Core → Notify → EmailJS)', !!approved && approved.to_email === email && /Plan Life/.test(approved.message), JSON.stringify(approved));
  check('…with a sign-in link to the admin panel', approved?.action_url === 'http://localhost:3100/login');

  // ---- owner sees the plan
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const o = await ownerCtx.newPage(); await autoConfirm(o);
  await o.goto('http://localhost:3100/login'); await o.fill('#id', phone); await o.fill('#pw', 'Owner12345'); await o.click('button[type=submit]');
  await o.waitForURL('**/center'); await settle(o);
  check('owner overview shows "Your plan: Premium" and days left', (await o.getByText('Your plan: Premium').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)) && (await o.getByText('day(s) left').first().isVisible()));

  // ---- plan ends in ~45 s: reminder, then exact suspension
  const endsAt = Date.now() + 45000;
  await api(`/platform/tenants/${id}/plan`, { method: 'PUT', body: JSON.stringify({ plan_code: 'premium', plan_expires_at: new Date(endsAt).toISOString() }) }, P);
  await fetch('http://localhost:9098/__sent', { method: 'DELETE' });
  const rem = await waitMail(/plan ends in/i, 40000);
  check('reminder email arrives (plan ends within 3 days) with the exact end', !!rem && /Premium plan of Plan Life/.test(rem.message) && rem.to_email === email, JSON.stringify(rem));
  let suspendedAt = 0; for (let i = 0; i < 90; i++) { d = await detail(); if (d.status === 'suspended') { suspendedAt = Date.now(); break; } await sleep(1000); }
  const late = (suspendedAt - endsAt) / 1000;
  check(`suspended automatically at the end moment (${late.toFixed(1)} s after it, limit 20 s)`, suspendedAt > 0 && late >= -1 && late < 20, `late=${late}`);
  check('reason recorded as "plan ended"', d.suspended_reason === 'plan_expired');
  const ended = await waitMail(/plan has ended/i, 30000);
  check('the owner is emailed that the plan ended and the center is suspended', !!ended && ended.to_email === email);
  const login = await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: phone, password: 'Owner12345' }) });
  check('the owner can no longer sign in (TENANT_SUSPENDED)', login.status === 403 && (await login.json()).code === 'TENANT_SUSPENDED');
  check('the owner\'s open session was signed out', await (async () => { await settle(o); await o.reload(); await o.waitForURL('**/login', { timeout: 15000 }).catch(() => {}); return o.url().includes('/login'); })());

  // ---- platform UI: reason shown, reactivate refused, extending brings it back
  await settle(); await page.goto(`http://localhost:3100/platform/centers/${id}`);
  check('platform page says why it is suspended and that the plan ended', (await has('Suspended because')) && (await has('Its plan ended')));
  await page.click('button:has-text("Reactivate")');
  check('Reactivate is refused with a clear message while the plan has ended', await has('plan has ended. Set a new end date first'));
  const future = new Date(Date.now() + 30 * 86400000); const z = (n) => String(n).padStart(2, '0');
  await page.fill('input[type=datetime-local]', `${future.getFullYear()}-${z(future.getMonth() + 1)}-${z(future.getDate())}T10:00`);
  await page.click('button:has-text("Save plan")');
  check('saving a future end date brings the center back automatically', await has('the center is active again'));
  const back = await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: phone, password: 'Owner12345' }) });
  check('the owner can sign in again', back.status === 200);

  // ---- manual suspend: allowed any time, different reason, no "plan ended" email
  await fetch('http://localhost:9098/__sent', { method: 'DELETE' });
  await settle(); await page.goto(`http://localhost:3100/platform/centers/${id}`); await page.click('button:has-text("Suspend")');
  check('manual suspend works at any time and says it was the platform team', (await has('The platform team suspended it')));
  await sleep(6000);
  check('a manual suspension does NOT send the "plan ended" email', !(await mails()).some((m) => /plan has ended/i.test(m.subject)));
  await page.click('button:has-text("Reactivate")');
  check('manual reactivate works (plan still valid)', await has('Done.'));
} catch (e) { check('script ran to the end', false, String(e).slice(0, 300)); await page.screenshot({ path: 'plans-fail.png', fullPage: true }).catch(() => {}); }
await browser.close();
console.log('page errors:', errors.length ? errors : 'none'); console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
