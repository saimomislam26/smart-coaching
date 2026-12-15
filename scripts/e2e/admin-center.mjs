// Browser test of the admin panel /center screens (profile, branches, settings, users, roles, Bangla). Resets demo-center state first. See README.md.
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
const BASE = 'http://localhost:3100';
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ← ' + extra}`); };
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
await autoConfirm(page);
const text = async (sel) => (await page.locator(sel).first().innerText().catch(() => '')) ;
const has = async (t, timeout = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout }).then(() => true).catch(() => false);
const shot = (n) => page.screenshot({ path: `shot-${n}.png`, fullPage: true });

// ---- reset demo-center state so the run is repeatable (API, not UI)
{
  const api = (p, o = {}) => fetch(`http://localhost:4100/api/v1${p}`, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  const l = await (await api('/auth/login', { method: 'POST', body: JSON.stringify({ identifier: '01700000001', password: 'Demo12345' }) })).json();
  const H = { authorization: `Bearer ${l.access_token}` };
  const br = await (await api('/branches?include_inactive=true', { headers: H })).json();
  for (const b of br.data) if (!b.is_main) await api(`/branches/${b.id}`, { method: 'DELETE', headers: H });
  const fl = await (await api('/settings/features.flags', { headers: H })).json();
  await api('/settings/features.flags', { method: 'PUT', headers: H, body: JSON.stringify({ value: { ...fl.value, multi_branch: false }, version: fl.version }) });
}
const sfx = Date.now().toString(36).slice(-5);

try {
  // ---- sign in
  await page.goto(`${BASE}/login`);
  await page.fill('#id', '01700000001'); await page.fill('#pw', 'Demo12345');
  await page.click('button[type=submit]');
  await page.waitForURL('**/center', { timeout: 15000 });
  check('owner signs in and lands on /center', true);
  await page.waitForSelector('nav a');
  const links = await page.locator('nav a').allInnerTexts();
  check('sidebar has Profile, Branches, Users, Roles, Settings', ['Profile', 'Branches', 'Users', 'Roles', 'Settings'].every((l) => links.includes(l)), links.join(','));

  // ---- profile
  await page.click('nav a:has-text("Profile")');
  await page.waitForSelector('#name');
  check('profile loads the center name', (await page.inputValue('#name')).length > 0);
  const original = await page.inputValue('#name');
  await page.fill('#name', `Demo Center ${sfx}`); await page.fill('#district', 'Dhaka');
  await page.click('button:has-text("Save")');
  check('profile save shows "Saved."', await has('Saved.'));
  await page.reload(); await page.waitForSelector('#name');
  check('profile change persisted after reload', (await page.inputValue('#name')) === `Demo Center ${sfx}` && (await page.inputValue('#district')) === 'Dhaka');
  await page.fill('#name', original); await page.click('button:has-text("Save")'); await has('Saved.');
  // upload validation (client-side, instant)
  await page.setInputFiles('input[type=file] >> nth=0', { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  check('wrong file type is refused with a clear message', await has('Only PNG, JPEG or WebP'));
  await page.setInputFiles('input[type=file] >> nth=0', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(3 * 1024 * 1024) });
  check('oversized logo is refused with a clear message', await has('too large'));
  await shot('profile');

  // ---- branches (multi_branch is off for the demo center → friendly limit message)
  await page.click('nav a:has-text("Branches")');
  await page.waitForSelector('#bn');
  check('branches list shows the main branch', await has('Main'));
  await page.fill('#bn', 'E2E Branch'); await page.fill('#bc', `E${sfx.slice(0, 4).toUpperCase()}`);
  await page.click('form button:has-text("Add")');
  const limited = await has('Multiple branches');
  check('adding a 2nd branch without the feature gives the friendly limit message', limited);

  // ---- settings: turn the feature on, check conflict handling
  await page.click('nav a:has-text("Settings")');
  await page.waitForSelector('text=Features');
  const flagBox = page.locator('[id="features.flags.multi_branch"]');
  await flagBox.waitFor();
  if (!(await flagBox.isChecked())) await flagBox.check();
  const featuresCard = page.locator('form', { has: flagBox });
  await featuresCard.locator('button:has-text("Save")').click();
  check('saving the Features section shows "Saved."', await has('Saved.'));
  // second tab with a stale copy → conflict
  const page2 = await ctx.newPage(); await autoConfirm(page2);
  await page2.goto(`${BASE}/center/settings`); await page2.waitForSelector('[id="fees.defaults.due_day"]');
  await page.locator('[id="fees.defaults.due_day"]').fill('12');
  await page.locator('form', { has: page.locator('[id="fees.defaults.due_day"]') }).locator('button:has-text("Save")').click();
  await has('Saved.');
  await page2.locator('[id="fees.defaults.due_day"]').fill('15');
  await page2.locator('form', { has: page2.locator('[id="fees.defaults.due_day"]') }).locator('button:has-text("Save")').click();
  check('stale save is rejected with the "someone else changed this" message', await page2.getByText('Someone else changed this setting').first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  await page2.waitForFunction(() => document.getElementById('fees.defaults.due_day')?.value === '12', null, { timeout: 6000 }).catch(() => {});
  check('…and the screen reloaded the newer value (12)', (await page2.locator('[id="fees.defaults.due_day"]').inputValue()) === '12');
  await page2.close();
  await shot('settings');
  // grading scale add/remove row
  await page.locator('button:has-text("Add grade")').click();
  check('grading scale row editor adds a row', await page.getByLabel('Grade').count() > 0);

  // ---- branches again (feature on now)
  await page.click('nav a:has-text("Branches")'); await page.waitForSelector('#bn');
  await page.fill('#bn', 'E2E Branch'); await page.fill('#bc', `E${sfx.slice(0, 4).toUpperCase()}`);
  await page.click('form button:has-text("Add")');
  check('branch can be added once the feature is on', await has('Branch added.'));
  await page.locator('tr', { hasText: 'E2E Branch' }).locator('button:has-text("Edit")').click();
  await page.locator('tr input[aria-label="Branch name"]').fill('E2E Branch Renamed');
  await page.locator('tr button:has-text("Save")').click();
  check('branch can be renamed', await has('E2E Branch Renamed'));
  await page.locator('tr', { hasText: 'E2E Branch Renamed' }).locator('button:has-text("Deactivate")').click();
  check('branch can be deactivated', await has('Inactive'));
  await page.locator('tr', { hasText: 'E2E Branch Renamed' }).locator('button:has-text("Delete")').click();
  check('branch can be deleted', await has('Branch deleted.'));
  check('main branch has no delete/deactivate buttons', (await page.locator('tr', { hasText: 'Main' }).first().locator('button:has-text("Delete")').count()) === 0);

  // ---- roles
  await page.click('nav a:has-text("Roles")');
  await page.waitForSelector('text=Standard');
  check('roles page lists standard roles', await has('Owner'));
  await page.click('button:has-text("New role")');
  await page.fill('#rn', `E2E Viewer ${sfx}`);
  const feesBox = page.locator('fieldset', { hasText: 'Fees' }).locator('label', { hasText: 'invoice · read' }).locator('input');
  await feesBox.check();
  await page.locator('form button:has-text("Save")').click();
  check('custom role created', await has('Role created.'));
  const roleCard = page.locator('div.rounded-\\[var\\(--radius-card\\)\\]', { hasText: `E2E Viewer ${sfx}` }).first();
  check('new role appears as Custom with 1 permission', (await roleCard.innerText().catch(() => '')).includes('Custom') && (await roleCard.innerText().catch(() => '')).includes('1 permissions'), await roleCard.innerText().catch(() => 'none'));
  await shot('roles');

  // ---- users
  await page.click('nav a:has-text("Users")');
  await page.waitForSelector('text=Demo Owner');
  check('users list shows the demo people', (await has('Demo Teacher')) && (await has('Demo Owner')));
  await page.fill('input[aria-label="Search name, phone or email"]', 'Teacher');
  await page.waitForTimeout(700);
  check('search narrows the list', !(await page.getByText('Demo Owner').first().isVisible().catch(() => false)));
  await page.fill('input[aria-label="Search name, phone or email"]', '');
  await page.click('button:has-text("Invite person")');
  const phone = `0175${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
  await page.fill('#un', `E2E Hire ${sfx}`); await page.fill('#up', phone);
  await page.locator('label', { hasText: `E2E Viewer ${sfx}` }).click();
  await page.click('button:has-text("Send invite")');
  check('invite sent', await has('Invite sent'));
  await page.fill('input[aria-label="Search name, phone or email"]', `E2E Hire ${sfx}`);
  check('invited person appears with status Invited', await page.locator('tr', { hasText: `E2E Hire ${sfx}` }).getByText('Invited').waitFor({ timeout: 6000 }).then(() => true).catch(() => false));
  await page.locator('tr', { hasText: `E2E Hire ${sfx}` }).locator('button:has-text("Edit")').click();
  await page.fill('#en', `E2E Hire ${sfx} B`); await page.click('form button:has-text("Save")');
  check('user details can be edited', await has('Details saved.'));
  // privilege check surfaces as a friendly message: owner CAN grant owner, so use a stronger test — suspend/activate the demo teacher
  await page.fill('input[aria-label="Search name, phone or email"]', 'Demo Teacher');
  await page.locator('tr', { hasText: 'Demo Teacher' }).locator('summary').click(); // account actions live in the row's "⋯" menu
  await page.locator('tr', { hasText: 'Demo Teacher' }).locator('button:has-text("Suspend")').click();
  check('teacher can be suspended', await has('Account suspended.'));
  await page.locator('tr', { hasText: 'Demo Teacher' }).locator('summary').click();
  await page.locator('tr', { hasText: 'Demo Teacher' }).locator('button:has-text("Activate")').click();
  check('…and activated again', await has('Account activated.'));
  await page.fill('input[aria-label="Search name, phone or email"]', 'Demo Owner');
  await page.waitForTimeout(600);
  check('the owner cannot suspend themselves (no button)', (await page.locator('tr', { hasText: 'Demo Owner' }).locator('button:has-text("Suspend")').count()) === 0);
  await shot('users');

  // cleanup role: it is in use by the invited hire → friendly refusal, then unassign + delete
  await page.click('nav a:has-text("Roles")'); await page.waitForSelector('text=Standard');
  await page.locator('div.rounded-\\[var\\(--radius-card\\)\\]', { hasText: `E2E Viewer ${sfx}` }).first().locator('button:has-text("Delete")').click();
  check('deleting a role that is in use gives the friendly message', await has('still assigned'));

  // ---- Bangla
  await page.click('button[aria-label="Switch language"]');
  await page.waitForTimeout(800);
  console.log('   cookies after toggle:', (await ctx.cookies()).filter((c) => c.name === 'locale').map((c) => c.value).join(',') || 'none', '| url', page.url());
  await page.goto(`${BASE}/center/users`);
  check('Bangla: users page is translated', await has('ব্যবহারকারী'));
  await page.goto(`${BASE}/center/settings`);
  check('Bangla: settings page is translated', await has('সেটিংস'));
  await page.click('button[aria-label="ভাষা পরিবর্তন"]'); await page.waitForTimeout(500);
} catch (e) {
  check('script ran to the end', false, String(e).slice(0, 300));
  await shot('failure').catch(() => {});
}
// restore demo center
await browser.close();
console.log('\nbrowser errors:', errors.length ? errors.slice(0, 8) : 'none');
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
