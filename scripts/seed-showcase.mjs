#!/usr/bin/env node
// A complete, believable demo center for manual checks and for the feature videos: "Smart Demo Academy".
// Everything is dummy data (@example.test addresses are never mailed). Safe to run again: it only adds what is missing.
// Usage:  node scripts/seed-showcase.mjs        (needs scripts/up.sh running; uses the dev platform admin)
// It prints every login at the end. All passwords: Demo12345
const API = process.env.API ?? 'http://localhost:4100/api/v1';
const PW = 'Demo12345';
const SLUG = 'smart-demo';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p, o = {}, t) => {
  for (let a = 0; a < 40; a++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429) { await sleep(Math.max(1, Number(r.headers.get('retry-after') ?? 5)) * 1000); continue; }
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('rate limited: ' + p);
};
const must = (r, what) => { if (r.s >= 300) throw new Error(`${what}: HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`); return r.b; };
const tryit = async (what, fn) => { try { return await fn(); } catch (e) { console.log(`  · ${what}: ${String(e.message ?? e).slice(0, 160)}`); return null; } };
const login = async (id, pw = PW, slug = SLUG) => { for (let i = 0; i < 20; i++) { const r = await api('/auth/login', { method: 'POST', body: { identifier: id, password: pw, ...(slug ? { tenant_slug: slug } : {}) } }); if (r.s !== 429) return r; await sleep(6000); } };
const dhaka = () => new Date(Date.now() + 6 * 3600_000);
const dateOf = (d) => d.toISOString().slice(0, 10);
const addDays = (n) => dateOf(new Date(dhaka().getTime() + n * 86400_000));
const pick = (a, i) => a[i % a.length];

const { execSync } = await import('node:child_process');
const used = new Set();
async function inviteCode(since) {
  for (let i = 0; i < 40; i++) {
    let out = ''; try { out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'email.skipped_reserved_address' || true`, { encoding: 'utf8' }); } catch { return null; }
    for (const l of out.split('\n').filter(Boolean).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m && !used.has(m[1])) { used.add(m[1]); return m[1]; } }
    await sleep(750);
  }
  return null;
}
async function accept(email, since) {
  const code = await inviteCode(since); if (!code) { console.log(`  ✗ no invitation code found for ${email}`); return false; }
  const r = await api('/auth/invite/accept', { method: 'POST', body: { identifier: email, otp: code, password: PW, tenant_slug: SLUG } });
  console.log(`  ${r.s === 204 ? '✓' : '✗'} ${email} can sign in${r.s === 204 ? '' : ` (HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 100)})`}`); return r.s === 204;
}

// ---- 1. the center -------------------------------------------------------------------------------------------------------------------------------
const plat = must(await login('admin@smartcoaching.local', 'Admin12345', null), 'platform sign-in').access_token;
let tenant = (await api(`/platform/tenants?q=${SLUG}&limit=5`, {}, plat)).b?.data?.find((t) => t.slug === SLUG);
if (!tenant) {
  const reg = must(await api('/tenants/register', { method: 'POST', body: {
    tenant_type: 'coaching_center', name: 'Smart Demo Academy', slug: SLUG, business_models: ['class_based'], mediums: ['bangla', 'english_version'], curricula: ['nctb'],
    phone: '01800000001', address: { district: 'Dhaka', line1: 'House 12, Road 5, Dhanmondi' }, default_locale: 'en', starter_template: 'nctb', plan_code: 'trial',
    owner: { display_name: 'Shahana Owner', phone: '01800000001', email: `owner@${SLUG}.example.test`, password: PW } } }), 'register');
  tenant = reg.tenant;
  must(await api(`/platform/tenants/${tenant.id}/approve`, { method: 'POST', body: {} }, plat), 'approve');
  must(await api(`/platform/tenants/${tenant.id}/plan`, { method: 'PUT', body: { plan_code: 'premium', plan_expires_at: new Date(Date.now() + 365 * 86400000).toISOString() } }, plat), 'plan');
  console.log('✓ center created and approved');
} else console.log('· center already exists');
if (tenant.status === 'pending') { must(await api(`/platform/tenants/${tenant.id}/approve`, { method: 'POST', body: {} }, plat), 'approve'); console.log('✓ center approved'); }
const tk = must(await login('01800000001'), 'owner sign-in').access_token;
const A = (p, o) => api(p, o, tk);

// ---- 2. structure, teachers, batches ------------------------------------------------------------------------------------------------------------
const classes = must(await A('/classes?limit=200'), 'classes').data;
const subjects = must(await A('/subjects?limit=200'), 'subjects').data;
const cls = (n) => classes.find((c) => c.name === n) ?? classes[0];
const sub = (n) => subjects.find((s) => s.name === n) ?? subjects[0];
const TEACHERS = [['Mr Anwar Hossain', 'Mathematics'], ['Ms Farhana Akter', 'English'], ['Dr Kamal Uddin', 'Physics'], ['Ms Sultana Razia', 'Chemistry']];
let teachers = must(await A('/teachers?limit=100'), 'teachers').data;
for (const [i, [name, subj]] of TEACHERS.entries()) {
  if (teachers.some((t) => t.name === name)) continue;
  await tryit(`teacher ${name}`, async () => must(await A('/teachers', { method: 'POST', body: { name, phone: `0181000000${i + 1}`, email: i === 0 ? `teacher@${SLUG}.example.test` : undefined, qualification: 'MSc', employment_type: 'full_time', subject_ids: [sub(subj).id] } }), 'teacher'));
}
teachers = must(await A('/teachers?limit=100'), 'teachers').data;
const BATCHES = [
  ['Class 9 Mathematics Morning', 'S-9M', 'Class 9', 'Mathematics', 0], ['Class 10 Physics Evening', 'S-10P', 'Class 10', 'Physics', 2],
  ['Class 8 English Weekend', 'S-8E', 'Class 8', 'English', 1], ['Class 10 Chemistry Evening', 'S-10C', 'Class 10', 'Chemistry', 3],
];
let batches = must(await A('/batches?limit=200'), 'batches').data.filter((b) => b.code?.startsWith('S-'));
for (const [name, code, cl, sj, ti] of BATCHES) {
  if (batches.some((b) => b.code === code)) continue;
  await tryit(`batch ${name}`, async () => {
    const b = must(await A('/batches', { method: 'POST', body: { name, code, class_id: cls(cl).id, capacity: 30, subject_ids: [sub(sj).id] } }), 'batch');
    must(await A(`/batches/${b.id}/status`, { method: 'POST', body: { status: 'open' } }), 'open');
    const t = teachers.find((x) => x.name === TEACHERS[ti][0]);
    if (t) await A(`/batches/${b.id}/teachers`, { method: 'PUT', body: { teachers: [{ teacher_id: t.id, subject_id: sub(sj).id }] } });
  });
}
batches = must(await A('/batches?limit=200'), 'batches').data.filter((b) => b.code?.startsWith('S-'));
const slots = [[[6, '16:00', '17:30'], [1, '16:00', '17:30']], [[0, '18:00', '19:30'], [2, '18:00', '19:30']], [[5, '09:00', '10:30'], [6, '09:00', '10:30']], [[0, '19:30', '21:00'], [3, '18:00', '19:30']]];
for (const [i, b] of batches.entries()) {
  const t = teachers.find((x) => x.name === TEACHERS[BATCHES.findIndex((q) => q[1] === b.code)]?.[0]);
  const rules = (await A(`/batches/${b.id}/schedule-rules`)).b?.data ?? [];
  if (!rules.length) for (const [wd, from, to] of slots[BATCHES.findIndex((q) => q[1] === b.code)] ?? slots[i % 4])
    await tryit('schedule rule', async () => must(await A(`/batches/${b.id}/schedule-rules`, { method: 'POST', body: { weekday: wd, start_time: from, end_time: to, teacher_id: t?.id, valid_from: addDays(-21) } }), 'rule'));
  await tryit('generate classes', async () => must(await A(`/batches/${b.id}/schedule/generate`, { method: 'POST', body: { from: addDays(-21), to: addDays(28) } }), 'generate'));
}
console.log(`✓ ${teachers.length} teachers, ${batches.length} open batches with weekly classes (3 weeks back, 4 weeks ahead)`);

// ---- 3. students and guardians ------------------------------------------------------------------------------------------------------------------
const FIRST = ['Anika', 'Rafi', 'Nusrat', 'Tanvir', 'Sadia', 'Imran', 'Mim', 'Arif', 'Tasnim', 'Hasan', 'Lamia', 'Shakib', 'Priya', 'Fahim', 'Jannat', 'Zubayer', 'Maliha', 'Rakib', 'Sumaiya', 'Siam', 'Nabila', 'Asif', 'Rima', 'Mehedi'];
const LAST = ['Rahman', 'Hossain', 'Islam', 'Chowdhury', 'Khan', 'Sarkar', 'Ahmed', 'Akter'];
let have = must(await A('/students?limit=200'), 'students').data;
const GUARDIANS = {};
for (let i = have.length; i < 24; i++) {
  const g = Math.floor(i / 2) % 12;        // pairs of siblings share a guardian
  const guardian = { name: `${pick(LAST, g)} Guardian ${g + 1}`, phone: `0183000${String(1000 + g)}`, relation: g % 2 ? 'father' : 'mother', ...(i === 0 || i === 1 ? { email: `parent@${SLUG}.example.test` } : {}) };
  await tryit(`student ${i}`, async () => {
    const b = batches[i % batches.length]; const cl = [cls('Class 8'), cls('Class 9'), cls('Class 10'), cls('Class 10')][i % batches.length];
    const s = must(await A('/students', { method: 'POST', body: { name: `${FIRST[i]} ${pick(LAST, g)}`, phone: `0182${String(1000000 + i)}`, gender: i % 2 ? 'female' : 'male', class_id: cl.id, email: i === 2 ? `student@${SLUG}.example.test` : undefined, guardian } }), 'student');
    const e = must(await A('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: b.id } }), 'enroll');
    await A(`/enrollments/${e.id}/approve`, { method: 'POST', body: {} });
  });
}
const students = must(await A('/students?limit=200'), 'students').data;
console.log(`✓ ${students.length} students with guardians, enrolled in the batches`);

// ---- 4. sign-in accounts: staff roles, one teacher, one student, one guardian ------------------------------------------------------------------
const roles = (await A('/auth/roles')).b?.data ?? [];
const STAFF = [['accounts_manager', 'Nasrin Accounts', 'accounts'], ['academic_coordinator', 'Kabir Academic', 'academic'], ['receptionist', 'Rupa Reception', 'reception']];
for (const [key, display_name, mailbox] of STAFF) {
  const email = `${mailbox}@${SLUG}.example.test`;
  const role = roles.find((r) => r.key === key); if (!role) { console.log(`  ✗ role ${key} not found`); continue; }
  const since = new Date(Date.now() - 1000).toISOString();
  const r = await A('/auth/users', { method: 'POST', body: { user_type: 'staff', display_name, email, roles: [{ role_id: role.id, scope_type: 'tenant' }] } });
  if (r.s === 409) { console.log(`· ${email} already exists`); continue; }
  if (r.s >= 300) { console.log(`  ✗ ${email}: HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 120)}`); continue; }
  await accept(email, since);
}
const inviteVia = async (url, email) => { const since = new Date(Date.now() - 1000).toISOString(); const r = await A(url, { method: 'POST', body: {} }); if (r.b?.code === 'ACCOUNT_ACTIVE' || r.b?.code === 'USER_EXISTS') { console.log(`· ${email} already has a login`); return; } if (r.s !== 200) { console.log(`  ✗ invite ${email}: HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 120)}`); return; } await accept(email, since); };
const t0 = teachers.find((t) => t.name === TEACHERS[0][0]); if (t0) await inviteVia(`/teachers/${t0.id}/invite`, `teacher@${SLUG}.example.test`);
const stu = students.find((s) => s.email === `student@${SLUG}.example.test`) ?? (await A('/students?q=student%40&limit=5')).b?.data?.[0]; if (stu) await inviteVia(`/students/${stu.id}/invite`, `student@${SLUG}.example.test`);
const kid = students[0] && (await A(`/students/${students[0].id}`)).b; const gd = kid?.guardians?.[0]; if (gd) await inviteVia(`/guardians/${gd.id}/invite`, `parent@${SLUG}.example.test`);

// ---- 5. attendance for the classes that already happened ---------------------------------------------------------------------------------------
const past = (await A(`/sessions?from=${addDays(-21)}&to=${addDays(0)}&limit=200`)).b?.data ?? [];
let marked = 0;
for (const [i, s] of past.entries()) {
  if (s.status !== 'scheduled' && s.status !== 'completed') continue;
  if (new Date(s.ends_at ?? s.starts_at ?? 0) > new Date()) continue;
  const roster = (await A(`/sessions/${s.id}/attendance`)).b; if (!roster?.students?.length) continue;
  const marks = roster.students.filter((x) => x.status === null || x.status === undefined).map((x, k) => ({ student_id: x.student_id ?? x.id, status: (k + i) % 9 === 0 ? 'absent' : (k + i) % 7 === 0 ? 'late' : 'present', ...((k + i) % 9 === 0 ? { absence_reason: 'Fever' } : {}) }));
  if (!marks.length) continue;
  const r = await A(`/sessions/${s.id}/attendance`, { method: 'PUT', body: { marks } }); if (r.s === 200) marked++;
}
// classes older than the 2-day editing window can no longer be marked through the screens, so the history is written straight into the demo database
try {
  const sql = `INSERT INTO student_attendance(tenant_id,session_id,student_id,status,method,marked_at)
    SELECT cs.tenant_id, cs.id, e.student_id, CASE WHEN abs(hashtext(e.student_id::text||cs.id::text)) % 11 = 0 THEN 'absent' WHEN abs(hashtext(e.student_id::text||cs.id::text)) % 7 = 0 THEN 'late' ELSE 'present' END, 'manual', cs.starts_at + interval '5 minutes'
      FROM class_sessions cs JOIN enrollments e ON e.batch_id = cs.batch_id AND e.status = 'approved'
     WHERE cs.tenant_id = '${tenant.id}' AND cs.ends_at < now() AND cs.status = 'scheduled' ON CONFLICT DO NOTHING;
    UPDATE class_sessions SET status = 'completed' WHERE tenant_id = '${tenant.id}' AND ends_at < now() AND status = 'scheduled';`;
  execSync('docker exec -i sc-core-db-1 psql -U postgres -d core -q', { input: sql, encoding: 'utf8' });
  console.log('✓ attendance history written for the classes of the last three weeks');
} catch (e) { console.log('  · attendance history: ' + String(e.message).slice(0, 140)); }
console.log(`✓ attendance marked through the screens for ${marked} recent classes`);

// ---- 6. fees, invoices, payments, and the money screens ---------------------------------------------------------------------------------------
await tryit('payment accounts', async () => must(await A('/billing/payment-accounts', { method: 'PUT', body: { bkash: '01800000001', nagad: '01800000001', instructions: 'Send Money, then report the transaction ID on your fees page.' } }), 'accounts'));
let plans = (await A('/billing/fee-plans?limit=50')).b?.data ?? [];
const mkPlan = async (name, body) => { let p = plans.find((x) => x.name === name); if (!p) { p = await tryit(`plan ${name}`, async () => must(await A('/billing/fee-plans', { method: 'POST', body: { name, ...body } }), 'plan')); } return p; };
const tuition = await mkPlan('Monthly tuition', { model: 'monthly', amount: '1500', due_day: 10, grace_days: 3, late_fee_type: 'flat', late_fee_value: '50' });
const admission = await mkPlan('Admission fee', { model: 'admission', amount: '500' });
if (tuition) for (const b of batches) await A('/billing/fee-assignments', { method: 'POST', body: { fee_plan_id: tuition.id, batch_id: b.id } });
const thisMonth = dateOf(dhaka()).slice(0, 7); const lastMonth = dateOf(new Date(dhaka().getTime() - 30 * 86400_000)).slice(0, 7);
for (const period of [lastMonth, thisMonth]) await tryit(`invoices ${period}`, async () => must(await A('/billing/invoices/generate', { method: 'POST', body: { period } }), 'generate'));
if (!(await A('/billing/discounts')).b?.length) {
  await tryit('discounts', async () => {
    must(await A('/billing/discounts', { method: 'POST', body: { name: 'Sibling discount', kind: 'sibling', value_type: 'percent', value: '10', stackable: true } }), 'sibling');
    must(await A('/billing/discounts', { method: 'POST', body: { name: 'Eid offer', kind: 'promo', promo_code: 'EID10', value_type: 'percent', value: '10', max_uses: 20, valid_from: addDays(-5), valid_to: addDays(25) } }), 'promo');
    must(await A('/billing/discounts', { method: 'POST', body: { name: 'Merit scholarship', kind: 'scholarship', value_type: 'flat', value: '300' } }), 'scholarship');
  });
}
const invs = (await A('/billing/invoices?limit=100')).b?.data ?? [];
const open = invs.filter((i) => i.status === 'issued' || i.status === 'partially_paid');
let paid = 0;
for (const [i, inv] of open.entries()) {
  const how = i % 6;
  if (how === 0 || how === 1 || how === 2) { const r = await A('/billing/payments', { method: 'POST', body: { invoice_id: inv.id, amount: inv.balance, method: how === 2 ? 'bkash' : 'cash', ...(how === 2 ? { transaction_ref: `BK${100000 + i}` } : {}), idempotency_key: `showcase-${inv.id}` } }); if (r.s === 201) paid++; }
  else if (how === 3) await A('/billing/payments', { method: 'POST', body: { invoice_id: inv.id, amount: String(Math.floor(Number(inv.balance) / 2)), method: 'cash', idempotency_key: `showcase-part-${inv.id}` } });
}
console.log(`✓ ${invs.length} invoices (two months), ${paid} paid in full, some part-paid, some left due`);
// a family reports a bKash payment (waits for the center), a forgive request, a one-off exam fee and a partial refund
const fam = await login(`parent@${SLUG}.example.test`);
if (fam.s === 200) {
  const ft = fam.b.access_token; const mine = (await api('/billing/me/fees', {}, ft)).b;
  const target = mine?.invoices?.find((i) => Number(i.balance) > 0 && !Number(i.pending_total));
  if (target) await tryit('family payment report', async () => must(await api('/billing/me/payments', { method: 'POST', body: { invoice_id: target.id, amount: target.balance, method: 'bkash', transaction_ref: `BKFAM${Date.now().toString().slice(-6)}` } }, ft), 'report'));
}
const stillOpen = ((await A('/billing/invoices?limit=100')).b?.data ?? []).filter((i) => i.status === 'issued');
if (stillOpen[0]) await tryit('forgive request', async () => must(await A(`/billing/invoices/${stillOpen[0].id}/waiver-requests`, { method: 'POST', body: { amount: '200', reason: 'Family hardship, approved by the principal' } }), 'waiver'));
await tryit('exam fee', async () => must(await A('/billing/invoices/one-off', { method: 'POST', body: { kind: 'exam', description: 'Model test fee', amount: '250', due_date: addDays(10), batch_id: batches[0]?.id } }), 'one-off'));
const refundable = ((await A('/billing/payments?status=completed&limit=20')).b?.data ?? []).find((p) => p.method === 'cash');
if (refundable) await tryit('partial refund', async () => must(await A(`/billing/payments/${refundable.id}/reverse`, { method: 'POST', body: { kind: 'refund', amount: '200', method: 'cash', reason: 'Skipped two classes' } }), 'refund'));
if (batches[0]) await tryit('announcement', async () => must(await A(`/batches/${batches[0].id}/announcements`, { method: 'POST', body: { title: 'Model test on Friday', message: 'Please bring your calculator and admit card. The test starts at 4 pm.' } }), 'announce'));

console.log(`
=====================================================================================================
 SMART DEMO ACADEMY — logins (password for every account: ${PW})
=====================================================================================================
 Admin panel (center)   http://localhost:3100/login        center code: ${SLUG}
   Owner                01800000001   (or owner@${SLUG}.example.test)
   Accounts manager     accounts@${SLUG}.example.test      — money pages only
   Academic coordinator academic@${SLUG}.example.test      — classes, attendance, admissions
   Receptionist         reception@${SLUG}.example.test     — students and admissions
 Website / portals      http://localhost:3200/login
   Teacher              teacher@${SLUG}.example.test       (Mr Anwar Hossain)
   Student              student@${SLUG}.example.test
   Guardian             parent@${SLUG}.example.test        (two children, sibling discount)
 Platform team          http://localhost:3100/platform     admin@smartcoaching.local / Admin12345
 Other tools            API gateway http://localhost:4100 · test mailbox (Mailpit) http://localhost:8025
=====================================================================================================`);
