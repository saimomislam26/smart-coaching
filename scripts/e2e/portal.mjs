// Website after sign-in: header/home react to who is signed in, each role's portal shows its own info, switching roles, sign-out,
// and the invitation e-mail → link → set password → sign in journey (needs fake-emailjs.mjs wired into Notify, see README.md).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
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
const WEB = 'http://localhost:3200', ADMIN = 'http://localhost:3100', API = 'http://localhost:4100/api/v1';
const api = (p, o = {}, t) => fetch(API + p, { ...o, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sfx = Date.now().toString(36).slice(-5);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage(); await autoConfirm(page);
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const has = (t, ms = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
const header = (name) => page.locator('header').getByText(name, { exact: true });
const signIn = async (id, pw, expect) => { await page.goto(`${WEB}/login`); await page.fill('#id', id); await page.fill('#pw', pw); await page.click('button[type=submit]'); await page.waitForURL(`**${expect}`, { timeout: 15000 }); };
try {
  // ---- anonymous
  await page.goto(WEB);
  check('anonymous visitor: header says "Sign in" and the hero offers the free trial', (await header('Sign in').isVisible()) && (await has('Start free trial')));

  // ---- student
  await signIn('01700000003', 'Demo12345', '/student');
  check('student lands on /student with their own name, role and center', (await has('Welcome, Demo Student')) && (await has('Student · Demo Coaching Center')));
  check('the account and center cards show real details', (await has('+8801700000003')) && (await has('demo-center')));
  check('the student sees their own sections (classes, attendance, fees) — not another role\'s', (await has('Today’s classes')) && (await has('Fees & receipts')) && (await page.getByText('Attendance sheets').count()) === 0);
  check('devices list marks this device', await has('This device'));
  await page.goto(WEB);
  check('home page now says "My portal" (not "Sign in") for the signed-in student', (await header('My portal').isVisible()) && (await header('Sign in').count()) === 0);
  check('the hero button is "My portal" too', (await page.locator('main a:has-text("My portal")').count()) > 0);
  await page.locator('main a:has-text("My portal")').first().click(); await page.waitForURL('**/student');
  check('…and it opens the student portal', true);
  await page.goto(`${WEB}/teacher`); await page.waitForURL('**/login', { timeout: 15000 });
  check('opening another role\'s portal sends the student to sign in', true);

  // ---- switch role without signing out: guardian
  await page.fill('#id', '01700000004'); await page.fill('#pw', 'Demo12345'); await page.click('button[type=submit]'); await page.waitForURL('**/guardian', { timeout: 15000 });
  check('signing in as a guardian (without signing out first) shows the guardian\'s own view', (await has('Welcome, Demo Guardian')) && (await has('Your children')));
  check('guardian sees how many students are linked', await has('student(s) linked to your account'));
  await page.goto(WEB); check('header still says "My portal"', await header('My portal').isVisible());

  // ---- teacher + change password (and back)
  await signIn('01700000002', 'Demo12345', '/teacher');
  check('teacher sees teaching sections', (await has('My batches')) && (await has('Attendance sheets')));
  await page.fill('#cur', 'Demo12345'); await page.fill('#new', 'short'); await page.click('button:has-text("Change password")');
  check('a weak new password is explained before sending', await has('at least 8 characters'));
  await page.fill('#new', 'Demo12345x'); await page.click('button:has-text("Change password")');
  check('password change works', await has('Password changed'));
  await page.fill('#cur', 'Demo12345x'); await page.fill('#new', 'Demo12345'); await page.click('button:has-text("Change password")');
  check('…and is changed back so the demo account is unchanged', await has('Password changed'));

  // ---- sign out
  await page.click('button:has-text("Sign out")'); await page.waitForURL('**/login');
  await page.goto(WEB);
  check('after sign-out the home page offers "Sign in" again', (await header('Sign in').isVisible()) && (await header('My portal').count()) === 0);

  // ---- Bangla portal
  await signIn('01700000003', 'Demo12345', '/student');
  await page.click('button[aria-label="Switch language"]'); await page.waitForTimeout(800);
  check('Bangla: the portal is translated', (await has('স্বাগতম')) && (await has('আপনার পড়াশোনা')));
  await page.click('button[aria-label="ভাষা পরিবর্তন"]'); await page.waitForTimeout(500);
  await page.click('button:has-text("Sign out")'); await page.waitForURL('**/login');

  // ---- staff signed in on the admin panel → website header offers the admin panel
  await page.goto(`${ADMIN}/login`); await page.fill('#id', '01700000001'); await page.fill('#pw', 'Demo12345'); await page.click('button[type=submit]'); await page.waitForURL('**/center');
  await page.goto(WEB);
  check('a signed-in center owner sees "Open admin panel" on the website', await header('Open admin panel').isVisible());
  await page.goto(`${ADMIN}/center`); await page.click('button:has-text("Sign out")'); await page.waitForURL('**/login');
  await page.goto(WEB);
  check('after signing out of the admin panel the website says "Sign in" again', await header('Sign in').isVisible());

  // ---- invitation by e-mail → link → set password → sign in
  const owner = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: '01700000001', password: 'Demo12345' }) })).json();
  const roles = (await (await api('/auth/roles', {}, owner.access_token)).json()).data;
  const mail = `inv${sfx}@example.test`;
  await fetch('http://localhost:9098/__sent', { method: 'DELETE' });
  const inv = await api('/auth/users', { method: 'POST', body: JSON.stringify({ user_type: 'teacher', display_name: `E2E Teacher ${sfx}`, email: mail, roles: [{ role_id: roles.find((r) => r.key === 'teacher').id }] }) }, owner.access_token);
  check('owner invites a teacher by email', inv.status === 201);
  let m = null; for (let i = 0; i < 30 && !m; i++) { m = (await (await fetch('http://localhost:9098/__sent')).json()).find((x) => x.to_email === mail); if (!m) await sleep(1000); }
  check('the invitation email is sent (Auth → Notify → EmailJS) with a 6-digit code', !!m && /^\d{6}$/.test(m.code), JSON.stringify(m));
  check('its link opens the WEBSITE invite page (a teacher uses the website), prefilled with who and which center', m?.action_url?.startsWith(`${WEB}/invite?id=${encodeURIComponent(mail)}&center=demo-center`), m?.action_url);
  check('the code is NOT in the link', !m?.action_url?.includes(m?.code ?? 'zzzzzz'));
  await page.goto(m.action_url);
  check('the invite page opens with the id and center already filled', (await page.inputValue('#id')) === mail && (await page.inputValue('#center')) === 'demo-center');
  await page.fill('#otp', m.code); await page.fill('#pw', 'Teacher12345');
  await page.click('button[type=submit]');
  check('entering the code and a password sets the account up', await has('Your password is set'));
  await page.click('a:has-text("Sign in")'); await page.fill('#id', mail); await page.fill('#pw', 'Teacher12345'); await page.click('button[type=submit]');
  await page.waitForURL('**/teacher', { timeout: 15000 });
  check('the new teacher signs in on the website and sees their own portal', await has(`Welcome, E2E Teacher ${sfx}`));
} catch (e) { check('script ran to the end', false, String(e).slice(0, 300)); await page.screenshot({ path: 'portal-fail.png', fullPage: true }).catch(() => {}); }
await browser.close();
try { execSync(`docker exec sc-auth-db-1 psql -U postgres -d auth -tA -c "DELETE FROM users WHERE display_name LIKE 'E2E Teacher %'"`); } catch { /* cleanup is best effort */ }
console.log('page errors:', errors.length ? errors : 'none'); console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
