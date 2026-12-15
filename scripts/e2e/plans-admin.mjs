// Plans managed from the admin side, owner-only visibility and role-based plan alerts — through the whole stack and the admin panel:
// platform admin adds / edits a plan (appears in the public catalog; a change applies to centers on it at once) → the owner sees "Your plan" with usage and picks who
// is told → a staff member never sees the plan and gets a neutral message at a limit. Throw-away "E2E People …" center + a throw-away plan (hidden at the end).
// Needs docker (invite code from Notify's dev log: MOCK_SMS_LOG_BODY + SKIP_RESERVED_EMAIL, the dev default) and playwright-core. See README.md.
import { execSync } from 'node:child_process';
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
const API = 'http://localhost:4100/api/v1'; const BASE = 'http://localhost:3100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p, o = {}, t) => {
  for (let i = 0; i < 20; i++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429) { await sleep(5000); continue; }
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('rate limited');
};
const sfx = Date.now().toString(36).slice(-5);
const code = `e2e-${sfx}`;
const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`; const staffMail = `clerk${sfx}@example.test`;
const OWN = 'Owner12345x', STAFF = 'Clerk12345x';

async function codeSince(since) {
  for (let i = 0; i < 40; i++) {
    const out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'email.skipped_reserved_address' || true`, { encoding: 'utf8' });
    for (const l of out.split('\n').filter(Boolean).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m) return m[1]; }
    await sleep(750);
  }
  return null;
}

const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
const mkPage = async () => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); }); await autoConfirm(p); return p; };
const has = (pg, t, ms = 10000) => pg.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
const signIn = async (pg, id, pw, url) => { await pg.goto(`${BASE}/login`); await pg.fill('#id', id); await pg.fill('#pw', pw); await pg.click('button[type=submit]'); await pg.waitForURL(url, { timeout: 20000 }); await pg.waitForSelector('nav a'); };

try {
  // ---------------- the platform team manages plans
  const pp = await mkPage();
  await signIn(pp, 'admin@smartcoaching.local', 'Admin12345', '**/platform');
  await pp.click('nav >> text=Plans'); await pp.waitForURL('**/platform/plans');
  check('the platform team sees the catalog, the retired plan marked hidden', (await has(pp, 'Basic')) && (await has(pp, 'Premium')) && (await pp.locator('tr', { hasText: 'Legacy Starter' }).getByText('hidden').isVisible()));
  await pp.getByRole('button', { name: 'Add a plan' }).click();
  await pp.getByRole('button', { name: 'Save' }).click();
  check('an empty form is explained before anything is sent', await has(pp, 'Code: 2–30 characters'));
  await pp.fill('#p-code', code); await pp.fill('#p-name', `E2E Plan ${sfx}`); await pp.fill('#p-name-bn', 'ই২ই প্ল্যান'); await pp.fill('#p-desc', 'Throw-away plan for tests');
  await pp.fill('#p-price', '777'); await pp.fill('#p-period', '30'); await pp.fill('#p-order', '55');
  await pp.fill('#p-max_active_students', '3');
  await pp.getByRole('button', { name: 'Save' }).click();
  check('the plan is added and listed with its numbers', (await has(pp, 'Plan added.')) && (await pp.locator('tr', { hasText: code }).innerText()).includes('৳777'));
  const pub = (await api('/plans')).b.data;
  check('and appears in the public catalog (what the sign-up page shows)', pub.some((p) => p.code === code && p.price_bdt === 777 && p.limits.max_active_students === 3 && p.name_bn === 'ই২ই প্ল্যান'));
  await pp.locator('tr', { hasText: code }).getByRole('button', { name: 'Edit' }).click();
  await pp.fill('#p-price', '888');
  await pp.getByLabel('Export', { exact: false }).first().check().catch(() => undefined);
  await pp.getByRole('button', { name: 'Save' }).click();
  check('editing saves and the public price follows at once', (await has(pp, 'Plan saved')) && (await api('/plans')).b.data.find((p) => p.code === code)?.price_bdt === 888);

  // ---------------- a center on that plan: owner and staff
  const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', plan_code: code, owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } })).b;
  await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat);
  const otk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
  check('a center registers on the new plan', reg.tenant?.plan_code === code);
  for (const nm of ['Plan Kid One', 'Plan Kid Two']) await api('/students', { method: 'POST', body: { name: nm } }, otk);
  const since = new Date(Date.now() - 1000).toISOString();
  const roleRows = (await api('/auth/roles', {}, otk)).b.data;
  const recep = roleRows.filter((r) => r.key === 'receptionist').sort((a, b) => (b.tenant_id ? 1 : 0) - (a.tenant_id ? 1 : 0))[0];
  const inv = await api('/auth/users', { method: 'POST', body: { user_type: 'staff', display_name: 'Clerk Karim', email: staffMail, roles: [{ role_id: recep.id }] } }, otk);
  check('the owner invites a staff member (receptionist)', inv.s === 201 || inv.s === 200, JSON.stringify(inv));
  const otp = await codeSince(since);
  const slug = reg.tenant.slug;
  check('the staff member accepts the invitation', (await api('/auth/invite/accept', { method: 'POST', body: { identifier: staffMail, otp, password: STAFF, tenant_slug: slug } })).s === 204);

  const op = await mkPage();
  await signIn(op, phone, OWN, '**/center');
  check('the owner sees "Your plan" with the plan name and its price', (await has(op, 'Your plan:')) && (await has(op, `E2E Plan ${sfx}`)) && (await has(op, '৳888 per 30 days')));
  check('the usage bar shows 2 / 3 students (amber, nearly full)', await has(op, '2 / 3'));
  await op.getByText('Included in your plan').click();
  check('the owner chooses who is told about the plan', await has(op, 'Who is told about the plan'));
  await op.getByLabel('Receptionist').check(); await op.getByRole('button', { name: 'Save' }).click();
  check('and saves it', await has(op, 'Saved.'));
  check('stored as owner + receptionist', JSON.stringify((await api('/settings/notifications.plan_alerts', {}, otk)).b.value.roles.sort()) === JSON.stringify(['owner', 'receptionist']));

  const sp = await mkPage();
  await signIn(sp, staffMail, STAFF, '**/center');
  check('a staff member sees NO plan card', (await sp.getByText('Your plan:').count()) === 0 && (await sp.getByText('Who is told about the plan').count()) === 0);
  check('the API agrees: plan and plan alerts are owner-only', await (async () => { const t = (await api('/auth/login', { method: 'POST', body: { identifier: staffMail, password: STAFF } })).b.access_token; return (await api('/plan', {}, t)).s === 403 && (await api('/settings/notifications.plan_alerts', {}, t)).s === 403 && (await api('/tenant', {}, t)).b.plan_code === undefined; })());
  await sp.click('nav >> text=Students'); await sp.waitForURL('**/center/students');
  await sp.getByRole('button', { name: 'Add student' }).first().click();
  await sp.fill('#s-name', 'Third Kid'); await sp.getByRole('button', { name: 'Save' }).click();
  check('the third student is allowed', await has(sp, 'Student added.'));
  await sp.getByRole('button', { name: 'Close' }).click().catch(() => undefined);
  await sp.getByRole('button', { name: 'Add student' }).first().click();
  await sp.fill('#s-name', 'Fourth Kid'); await sp.getByRole('button', { name: 'Save' }).click();
  check('at the limit staff only read "contact the center owner"', await has(sp, 'Please contact the center owner'));
  const bodyText = (await sp.locator('main').innerText()).toLowerCase();
  check('without plan names, prices or numbers', !/e2e plan|৳|upgrade|\b888\b/.test(bodyText), bodyText.slice(0, 200));

  // the owner sees the details for the same attempt
  await api('/students', { method: 'POST', body: { name: 'Fourth Kid' } }, otk).then((r) => check('the owner gets the details (plan, number)', r.s === 403 && /allows 3 active students/.test(r.b.title), JSON.stringify(r.b).slice(0, 200)));

  // raising the limit from the admin side applies at once
  await pp.locator('tr', { hasText: code }).getByRole('button', { name: 'Edit' }).click();
  await pp.fill('#p-max_active_students', '10'); await pp.getByRole('button', { name: 'Save' }).click();
  check('the platform team raises the limit', await has(pp, 'Plan saved'));
  check('and the center can add the student right away', (await api('/students', { method: 'POST', body: { name: 'Fourth Kid' } }, otk)).s === 201);
  await op.reload(); await op.waitForSelector('nav a');
  check('the owner card follows: 4 / 10', await has(op, '4 / 10'));

  // retire the throw-away plan (kept in the table because a center is on it)
  const hide = await api(`/platform/plans/${code}`, { method: 'PUT', body: { ...pub.find((p) => p.code === code), price_bdt: 888, features: [], limits: { max_active_students: 10 }, is_active: false, sort_order: 55 } }, plat);
  check('the plan is hidden again (and gone from the sign-up list)', hide.s === 200 && !(await api('/plans')).b.data.some((p) => p.code === code));
  check('no browser errors', errors.length === 0, errors.join(' | '));
} catch (e) { check('script ran to the end', false, String(e).split('\n')[0]); }
finally { await browser.close(); }
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
