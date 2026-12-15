// Browser test of the invite journey: owner invites (API) → invited person accepts on /invite (wrong code, then right code) → signs in to the panel.
// Reads the invite code from the Auth outbox via `docker exec` (stands in for the SMS the Notify service would send). See README.md.
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const api = (p, o = {}) => fetch(`http://localhost:4100/api/v1${p}`, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
const sfx = Date.now().toString(36).slice(-5);
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const owner = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: '01700000001', password: 'Demo12345' }) })).json();
const H = { authorization: `Bearer ${owner.access_token}` };
const roles = (await (await api('/auth/roles', { headers: H })).json()).data;
const inv = await api('/auth/users', { method: 'POST', headers: H, body: JSON.stringify({ user_type: 'staff', display_name: `E2E Invitee ${sfx}`, phone, roles: [{ role_id: roles.find((r) => r.key === 'receptionist').id }] }) });
check('owner invites a new person', inv.status === 201);
const code = execSync(`docker exec sc-auth-db-1 psql -U postgres -d auth -tA -c "SELECT payload->>'code' FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'to'='+88${phone}' ORDER BY occurred_at DESC LIMIT 1"`).toString().trim();
check('an invite code was issued', /^\d{6}$/.test(code), code);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 420, height: 900 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const has = (t, ms = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
try {
  await page.goto('http://localhost:3100/login');
  await page.click('a:has-text("Have an invite code?")'); await page.waitForURL('**/invite');
  check('login page links to the invite page', true);
  await page.fill('#id', phone); await page.fill('#otp', code === '000000' ? '111111' : '000000'); await page.fill('#pw', 'Invited12345');
  await page.click('button[type=submit]');
  check('a wrong code is refused with a friendly message', await has('The code is wrong or has expired'));
  await page.fill('#otp', code); await page.fill('#pw', 'short');
  await page.click('button[type=submit]');
  check('a weak password is refused', await has('at least 8 characters'));
  await page.fill('#pw', 'Invited12345'); await page.click('button[type=submit]');
  check('the right code sets the password', await has('Your password is set'));
  await page.click('a:has-text("Back to sign in")'); await page.waitForSelector('#id');
  await page.fill('#id', phone); await page.fill('#pw', 'Invited12345'); await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 });
  check('the invited person signs in and reaches the panel', true);
  await page.waitForSelector('nav a'); await page.click('nav a:has-text("Users")');
  const forbidden = await has('You do not have permission');
  check('as a receptionist the Users page says they lack permission and offers no "Invite person" button', forbidden && (await page.locator('button:has-text("Invite person")').count()) === 0);
  check('the same code cannot be used twice', await (async () => { const r = await api('/auth/invite/accept', { method: 'POST', body: JSON.stringify({ identifier: phone, otp: code, password: 'Another12345' }) }); return r.status === 400; })());
  await page.context().addCookies([{ name: 'locale', value: 'bn', url: 'http://localhost:3100' }]);   // the standalone pages have no language switch; the cookie is what the panel's switch sets
  await page.goto('http://localhost:3100/invite');
  check('Bangla invite page', await has('আমন্ত্রণ'));
} catch (e) { check('script ran to the end', false, String(e).slice(0, 300)); }
await browser.close();
execSync(`docker exec sc-auth-db-1 psql -U postgres -d auth -tA -c "DELETE FROM users WHERE display_name LIKE 'E2E Invitee %'"`);
console.log('page errors:', errors.length ? errors : 'none'); console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
