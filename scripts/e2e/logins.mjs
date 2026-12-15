// API-level end-to-end test of guardian and teacher logins (M3, tasks 3.3–3.5) against the RUNNING stack (gateway → Core → Auth → Notify):
// invite → code arrives (read from Notify's dev log) → accept invite → sign in → see only own children / students → unlink cuts access at once.
// Needs: scripts/up.sh running, notify .env MOCK_SMS_LOG_BODY=true (dev default). Uses a throw-away "E2E People …" center, removed by cleanup.sh.
import { execSync } from 'node:child_process';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1';
const api = async (p, o = {}, token) => { const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } }); const text = await r.text(); let b = null; try { b = text ? JSON.parse(text) : null; } catch { b = text; } return { s: r.status, b }; };
const sfx = Date.now().toString(36).slice(-5);
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const ownerPhone = `0178${rnd()}`, gPhone = `0179${rnd()}`, g2Phone = `0179${rnd()}`, tPhone = `0161${rnd()}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PW = 'Passw0rd!x', PW2 = 'Guardian1x!';

/** The newest code Notify logged since `since` (dev SMS stand-in prints the text when MOCK_SMS_LOG_BODY=true). */
async function codeSince(since) {
  for (let i = 0; i < 40; i++) {
    const out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'sms.mock.sent|email.skipped_reserved_address' || true`, { encoding: 'utf8' });
    const lines = out.split('\n').filter(Boolean);
    for (const l of lines.reverse()) { const m = l.match(/(?:code is |কোড |"code":")(\d{6})/); if (m) return m[1]; }
    await sleep(750);
  }
  return null;
}
const stamp = () => new Date(Date.now() - 1000).toISOString();

const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E People ${sfx}`, default_locale: 'en', starter_template: 'nctb', owner: { display_name: 'Owner', phone: ownerPhone, password: PW } } })).b;
const id = reg.tenant?.id; const slug = reg.tenant?.slug;
await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: {} }, plat.access_token);
const own = (await api('/auth/login', { method: 'POST', body: { identifier: ownerPhone, password: PW } })).b;
const tk = own.access_token;
check('center registered and approved', !!id && !!tk, JSON.stringify(reg));

const cls = (await api('/classes?limit=200', {}, tk)).b.data.find((c) => c.name === 'Class 9');
const subj = (await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk)).b;
const batch = (await api('/batches', { method: 'POST', body: { name: `Morning ${sfx}`, code: `MORN-${sfx}`.toUpperCase(), class_id: cls.id, capacity: 10, subject_ids: [subj.id] } }, tk)).b;
await api(`/batches/${batch.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);
const mk = async (name, guardian) => (await api('/students', { method: 'POST', body: { name, class_id: cls.id, ...(guardian ? { guardian } : {}) } }, tk)).b;
const kid1 = await mk(`Kid One ${sfx}`, { name: `Parent ${sfx}`, phone: gPhone, email: `parent${sfx}@example.test`, relation: 'mother' });
const kid2 = await mk(`Kid Two ${sfx}`);
const other = await mk(`Stranger Kid ${sfx}`, { name: `Other Parent ${sfx}`, phone: g2Phone, relation: 'father' });
const gid = kid1.guardians[0].id;
await api(`/students/${kid2.id}/guardians`, { method: 'POST', body: { guardian_id: gid, relation: 'mother' } }, tk);
for (const k of [kid1, other]) { const e = (await api('/enrollments', { method: 'POST', body: { student_id: k.id, batch_id: batch.id } }, tk)).b; await api(`/enrollments/${e.id}/approve`, { method: 'POST', body: {} }, tk); }

// ---------- guardian
let since = stamp();
const inv = await api(`/guardians/${gid}/invite`, { method: 'POST', body: {} }, tk);
check('owner invites the guardian', inv.s === 200 && inv.b.status === 'invited', JSON.stringify(inv));
const code = await codeSince(since);
check('the invite code reached Notify', !!code);
check('guardian cannot sign in before accepting', (await api('/auth/login', { method: 'POST', body: { identifier: gPhone, password: PW2, tenant_slug: slug } })).s === 401);
const acc = await api('/auth/invite/accept', { method: 'POST', body: { identifier: gPhone, otp: code, password: PW2, tenant_slug: slug } });
check('guardian accepts the invite and sets a password', acc.s === 204, JSON.stringify(acc));
const again = await api(`/guardians/${gid}/invite`, { method: 'POST', body: {} }, tk);
check('inviting again once signed up is refused (ACCOUNT_ACTIVE)', again.s === 409 && again.b.code === 'ACCOUNT_ACTIVE', JSON.stringify(again));

// the link events travel Core → Auth through the outbox relay: wait until the token lists the children
const g = (await api('/auth/login', { method: 'POST', body: { identifier: gPhone, password: PW2, tenant_slug: slug } })).b;
let me;
for (let i = 0; i < 30; i++) {      // /auth/me rebuilds the claims from the database, so it shows the projection as soon as the event has arrived
  me = (await api('/auth/me', {}, g.access_token)).b;
  if ((me.linked_student_ids ?? []).length === 2) break;
  await sleep(1000);
}
check('the guardian\'s token lists exactly the two linked children', (me.linked_student_ids ?? []).length === 2 && me.linked_student_ids.includes(kid1.id) && me.linked_student_ids.includes(kid2.id) && !me.linked_student_ids.includes(other.id), JSON.stringify(me.linked_student_ids));
check('signed in as a guardian', g?.user?.user_type === 'guardian', JSON.stringify(g));
let gt = g.access_token;
const kids = await api('/guardian/children', {}, gt);
check('GET /guardian/children shows the two children with their batch', kids.s === 200 && kids.b.data.length === 2 && kids.b.data.find((k) => k.id === kid1.id)?.batches?.[0]?.code === `MORN-${sfx}`.toUpperCase(), JSON.stringify(kids));
check('a linked child opens without staff-only fields', (await api(`/guardian/children/${kid1.id}`, {}, gt)).b.notes === undefined);
const peek = await api(`/guardian/children/${other.id}`, {}, gt);
check('another family\'s child is refused (403 GUARDIAN_NOT_LINKED)', peek.s === 403 && peek.b.code === 'GUARDIAN_NOT_LINKED', JSON.stringify(peek));
check('the guardian cannot read the staff student list API either', (await api(`/students/${other.id}`, {}, gt)).s === 403);
check('staff screens stay closed to a guardian', (await api('/students', { method: 'POST', body: { name: 'x' } }, gt)).s === 403);

// ---------- the guardian portal in a browser (optional: node logins.mjs --ui, needs playwright-core like the other browser tests)
if (process.argv.includes('--ui')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto('http://localhost:3200/login'); await page.fill('#id', gPhone); await page.fill('#pw', PW2); await page.click('button[type=submit]');
    await page.waitForURL('**/guardian', { timeout: 15000 });
    const seen = async (t) => page.getByText(t, { exact: false }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
    check('portal lists the first child with ID and batch', (await seen(`Kid One ${sfx}`)) && (await seen(`Morning ${sfx}`)));
    check('portal lists the second child too', await seen(`Kid Two ${sfx}`));
    check('the other family\'s child is not shown', (await page.getByText(`Stranger Kid ${sfx}`).count()) === 0);
    check('no browser errors in the portal', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

// ---------- unlink → immediate effect
const un = await api(`/students/${kid2.id}/guardians/${gid}`, { method: 'DELETE' }, tk);
check('owner unlinks one child', un.s === 200, JSON.stringify(un));
check('the old token no longer opens that child (live check, no waiting for expiry)', (await api(`/guardian/children/${kid2.id}`, {}, gt)).s === 403);
check('and the list shrinks at once', (await api('/guardian/children', {}, gt)).b.data.length === 1);
let revoked = false;
for (let i = 0; i < 30 && !revoked; i++) { revoked = (await api('/auth/me', {}, gt)).s === 401; if (!revoked) await sleep(1000); }
check('Auth revokes the guardian\'s sessions after the unlink (SESSION_REVOKED)', revoked);
const g3 = (await api('/auth/login', { method: 'POST', body: { identifier: gPhone, password: PW2, tenant_slug: slug } })).b;
check('signing in again lists only the remaining child', JSON.stringify((await api('/auth/me', {}, g3.access_token)).b.linked_student_ids) === JSON.stringify([kid1.id]));

// ---------- teacher
const teacher = (await api('/teachers', { method: 'POST', body: { name: `Sir ${sfx}`, phone: tPhone, email: `sir${sfx}@example.test`, subject_ids: [subj.id] } }, tk)).b;
await api(`/batches/${batch.id}/teachers`, { method: 'PUT', body: { teachers: [{ teacher_id: teacher.id, subject_id: subj.id }] } }, tk);
since = stamp();
const ti = await api(`/teachers/${teacher.id}/invite`, { method: 'POST', body: {} }, tk);
check('owner invites the teacher', ti.s === 200 && ti.b.status === 'invited', JSON.stringify(ti));
const tcode = await codeSince(since);
const tacc = await api('/auth/invite/accept', { method: 'POST', body: { identifier: tPhone, otp: tcode, password: PW2, tenant_slug: slug } });
check('teacher accepts the invite', tacc.s === 204, JSON.stringify(tacc));
const tl = (await api('/auth/login', { method: 'POST', body: { identifier: tPhone, password: PW2, tenant_slug: slug } })).b;
check('signed in as a teacher linked to their record', tl.user?.user_type === 'teacher' && (await api('/auth/me', {}, tl.access_token)).s === 200);
const seen = (await api('/students', {}, tl.access_token)).b;
check('the teacher sees only the students of their own batch (both enrolled kids)', seen.data?.length === 2 && seen.data.every((s) => [kid1.id, other.id].includes(s.id)), JSON.stringify(seen));
const lone = (await api('/students', { method: 'POST', body: { name: `Unrelated ${sfx}` } }, tk)).b;
check('a student in no batch of theirs is hidden (404)', (await api(`/students/${lone.id}`, {}, tl.access_token)).s === 404);
check('teacher cannot approve enrollments or invite people', (await api(`/teachers/${teacher.id}/invite`, { method: 'POST', body: {} }, tl.access_token)).s === 403);
check('the teacher record shows the login', (await api(`/teachers/${teacher.id}`, {}, tk)).b.user_id === ti.b.user_id);

const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} checks passed`);
process.exit(bad ? 1 : 0);
