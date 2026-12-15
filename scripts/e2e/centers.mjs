// One login, several centers (M3 follow-up) through the whole stack and the website: a guardian invited by TWO centers with the same email joins them
// into one login (existing password required), signing in offers both centers (name from Core), each center shows only its own children, switching works,
// a student gets their own login, and nothing leaks between the centers. Uses two throw-away "E2E People …" centers (removed by cleanup.sh).
// Needs docker (reads invite codes from Notify's dev log: MOCK_SMS_LOG_BODY=true + SKIP_RESERVED_EMAIL=true, the dev default) and playwright-core (for --ui).
import { execSync } from 'node:child_process';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const WEB = 'http://localhost:3200';
const api = async (p, o = {}, t) => { const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } }); const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; } return { s: r.status, b }; };
const sfx = Date.now().toString(36).slice(-5);
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const PW = 'Passw0rd!x', OWN = 'Owner12345x';
const parent = `parent${sfx}@example.test`, kidMail = `kid${sfx}@example.test`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const usedCodes = new Set();     // the same log window can still hold the previous invite's code: only a code never used before is the new one
async function codeSince(since) {
  for (let i = 0; i < 40; i++) {
    const out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'email.skipped_reserved_address' || true`, { encoding: 'utf8' });
    for (const l of out.split('\n').filter(Boolean).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m && !usedCodes.has(m[1])) { usedCodes.add(m[1]); return m[1]; } }
    await sleep(750);
  }
  return null;
}
const stamp = () => new Date(Date.now() - 1000).toISOString();

// the gateway allows 10 sign-ins / invite acceptances per minute per address; start only when the window is free (several runs in a row would otherwise trip it)
for (let i = 0; i < 30; i++) {
  const probes = await Promise.all(['/auth/login', '/auth/invite/accept'].map((p) => api(p, { method: 'POST', body: { identifier: 'nobody@example.test', password: 'x', otp: '000000', tenant_slug: 'none' } })));
  if (probes.every((r) => r.s !== 429)) break;
  await sleep(5000);
}
const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b;
async function center(label) {
  const phone = `0178${rnd()}`;
  const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${label} ${sfx}`, default_locale: 'en', starter_template: 'nctb', owner: { display_name: `Owner ${label}`, phone, email: `owner${label}${sfx}@example.test`, password: OWN } } })).b;
  await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat.access_token);
  const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
  const cls = (await api('/classes?limit=200', {}, tk)).b.data.find((c) => c.name === 'Class 9');
  return { id: reg.tenant.id, slug: reg.tenant.slug, name: `E2E People ${label} ${sfx}`, tk, cls };
}
const A = await center('A'); const B = await center('B');
check('two centers registered and approved', !!A.id && !!B.id && A.id !== B.id);

const mkKid = async (c, name, extra = {}) => (await api('/students', { method: 'POST', body: { name, class_id: c.cls.id, ...extra } }, c.tk)).b;
const kidA = await mkKid(A, `Kid of A ${sfx}`, { email: kidMail, guardian: { name: `Parent ${sfx}`, email: parent, relation: 'mother' } });
const kidB = await mkKid(B, `Kid of B ${sfx}`, { guardian: { name: `Parent ${sfx}`, email: parent, relation: 'mother' } });
const gA = kidA.guardians[0].id, gB = kidB.guardians[0].id;
const accept = (c, email, code, pw) => api('/auth/invite/accept', { method: 'POST', body: { identifier: email, otp: code, password: pw, tenant_slug: c.slug } });
const login = (id, pw, extra = {}) => api('/auth/login', { method: 'POST', body: { identifier: id, password: pw, ...extra } });

// ---------- center A: first login of this person
let since = stamp();
check('A invites the guardian', (await api(`/guardians/${gA}/invite`, { method: 'POST', body: {} }, A.tk)).s === 200);
const codeA = await codeSince(since);
check('A: the code arrived', !!codeA);
check('A: the guardian sets a password', (await accept(A, parent, codeA, PW)).s === 204);
const first = await login(parent, PW);
check('with one center, signing in goes straight in (no choice)', first.s === 200 && !!first.b.access_token && !first.b.choose_center && first.b.user.tenant_id === A.id, JSON.stringify(first.b).slice(0, 200));

// ---------- center B: the same email joins the same login
since = stamp();
check('B invites the same email', (await api(`/guardians/${gB}/invite`, { method: 'POST', body: {} }, B.tk)).s === 200);
const codeB = await codeSince(since);
const wrong = await accept(B, parent, codeB, 'Another1password');
check('B: a different password is refused (ACCOUNT_EXISTS) and the code stays valid', wrong.s === 409 && wrong.b.code === 'ACCOUNT_EXISTS', JSON.stringify(wrong));
check('B: with the existing password the center joins the login', (await accept(B, parent, codeB, PW)).s === 204);

// ---------- one login, two centers
const both = await login(parent, PW);
check('signing in now offers both centers and opens none', both.s === 200 && both.b.choose_center === true && !both.b.access_token && both.b.centers.length === 2, JSON.stringify(both.b).slice(0, 300));
const names = Object.fromEntries((both.b.centers ?? []).map((c) => [c.name, c]));
check('each card has the center name from Core, the role and the child count', names[A.name]?.tenant_id === A.id && names[B.name]?.tenant_id === B.id && names[A.name]?.user_type === 'guardian' && typeof names[A.name]?.children_count === 'number', JSON.stringify({ want: [A.name, B.name], got: both.b.centers }));
check('a wrong password shows no centers', (await login(parent, 'Wrong1password')).b.centers === undefined);

const inA = (await login(parent, PW, { tenant_id: A.id })).b;
// (children appear in the token only after the link event reached Auth; the self endpoint reads Core directly)
const kidsA = (await api('/guardian/children', {}, inA.access_token)).b.data;
check('center A shows only A\'s child', kidsA.length === 1 && kidsA[0].id === kidA.id, JSON.stringify(kidsA));
check('A\'s session cannot open B\'s child', (await api(`/guardian/children/${kidB.id}`, {}, inA.access_token)).s === 403);
const list = (await api('/auth/me/centers', {}, inA.access_token)).b.data;
check('the signed-in person lists both centers, A marked as current', list.length === 2 && list.find((c) => c.tenant_id === A.id)?.current === true);
const sw = await api('/auth/switch', { method: 'POST', body: { tenant_id: B.id } }, inA.access_token);
check('switching to B needs no password; the A session ends', sw.s === 200 && sw.b.user.tenant_id === B.id && (await api('/auth/me', {}, inA.access_token)).s === 401);
{ const kb = (await api('/guardian/children', {}, sw.b.access_token)).b.data; check('after switching only B\'s child is visible', kb.length === 1 && kb[0].id === kidB.id, JSON.stringify(kb)); }

// ---------- a student with their own login
since = stamp();
check('A invites the student (own email)', (await api(`/students/${kidA.id}/invite`, { method: 'POST', body: {} }, A.tk)).s === 200);
const codeS = await codeSince(since);
check('the student sets a password', (await accept(A, kidMail, codeS, PW)).s === 204);
const st = (await login(kidMail, PW)).b;
check('the student signs in (one center: straight in)', st.user?.user_type === 'student' && !!st.access_token, JSON.stringify(st).slice(0, 150));
const me = (await api('/student/me', {}, st.access_token)).b;
check('GET /student/me shows only their own record, no staff fields', me.id === kidA.id && me.notes === undefined && me.qr_token === undefined && Array.isArray(me.guardians) && me.guardians[0]?.phone === undefined, JSON.stringify(me).slice(0, 200));
check('the staff student API stays closed to the student', (await api(`/students/${kidB.id}`, {}, st.access_token)).s === 403 && (await api(`/students/${kidA.id}`, {}, st.access_token)).s === 403);

// ---------- in the browser
if (process.argv.includes('--ui')) {
  await sleep(62000);                       // the gateway allows 10 sign-ins per minute; the API part above used most of them
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const seen = (t, ms = 10000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
  try {
    await page.goto(`${WEB}/login`); await page.fill('#id', parent); await page.fill('#pw', PW); await page.click('button[type=submit]');
    check('UI: signing in shows the two center cards', (await seen('Which center do you want to open?')) && (await seen(A.name)) && (await seen(B.name)));
    await page.getByRole('button', { name: `Open: ${B.name}` }).click();
    await page.waitForURL('**/guardian', { timeout: 15000 });
    check('UI: B\'s portal shows only B\'s child', (await seen(`Kid of B ${sfx}`)) && (await page.getByText(`Kid of A ${sfx}`).count()) === 0);
    check('UI: the portal offers "Switch center"', await seen('Switch center (2)'));
    await page.getByRole('link', { name: /Switch center/ }).click(); await page.waitForURL('**/centers');
    check('UI: "My centers" lists both, B as open now', (await seen(A.name)) && (await seen('open now')));
    await page.getByRole('button', { name: `Open: ${A.name}` }).click();
    await page.waitForURL('**/guardian', { timeout: 15000 });
    check('UI: A\'s portal shows only A\'s child', (await seen(`Kid of A ${sfx}`)) && (await page.getByText(`Kid of B ${sfx}`).count()) === 0);
    check('UI: no browser errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('UI steps ran to the end', false, String(e).split('\n')[0] + ' | page: ' + (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
  } finally { await browser.close(); }
}

const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
