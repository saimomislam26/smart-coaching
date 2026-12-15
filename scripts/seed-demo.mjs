#!/usr/bin/env node
// Dummy data for DEVELOPMENT and demos (nothing here is real): five centers on different plans with students, teachers, batches and approved
// enrollments, plus some people for the existing demo center — so the platform team sees a populated centers list, plan usage bars are not empty,
// and the "almost full" alerts have something to show. Idempotent: a center that already exists (same center code) is left alone.
// Usage:  node scripts/seed-demo.mjs        (needs scripts/up.sh running; uses the dev platform admin)
// Logins:  owners  01700000021 … 01700000025  (password Demo12345);  demo center owner 01700000001 / Demo12345
// Portal logins (printed at the end): student nila@example.test (in two centers) and guardian guardian@example.test, password Demo12345.
// All emails are @example.test, so no real mail is sent.
const API = process.env.API ?? 'http://localhost:4100/api/v1';
const PW = 'Demo12345';
const api = async (p, o = {}, t) => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, Math.max(1, Number(r.headers.get('retry-after') ?? 5)) * 1000)); continue; }   // the gateway limits requests per minute: wait and go on
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('still rate limited: ' + p);
};
const must = (r, what) => { if (r.s >= 300) throw new Error(`${what}: HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`); return r.b; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MALE = ['Rahim', 'Karim', 'Jamal', 'Hasan', 'Imran', 'Sabbir', 'Tanvir', 'Rakib', 'Mehedi', 'Shakib', 'Nayeem', 'Arif', 'Fahim', 'Tamim', 'Zubayer', 'Siam', 'Rafi', 'Asif'];
const FEMALE = ['Ayesha', 'Fatima', 'Nusrat', 'Sadia', 'Tasnim', 'Mim', 'Nabila', 'Rima', 'Sumaiya', 'Tahmina', 'Jannat', 'Lamia', 'Maliha', 'Shirin', 'Priya', 'Anika'];
const FAMILY = ['Ahmed', 'Hossain', 'Islam', 'Rahman', 'Chowdhury', 'Khan', 'Sarkar', 'Mia', 'Akter', 'Begum', 'Uddin', 'Talukdar', 'Bhuiyan', 'Siddique', 'Mondal'];
const BN = ['আরিফ হোসেন', 'সুমাইয়া আক্তার', 'তানভীর আহমেদ', 'নুসরাত জাহান', 'মেহেদী হাসান', 'রাবেয়া খাতুন', 'ফারহান ইসলাম', 'মিম চৌধুরী'];
const SUBJECTS = ['Mathematics', 'Physics', 'Chemistry', 'Biology', 'English', 'Bangla', 'ICT'];
const pick = (a, i) => a[i % a.length];
const person = (i, tag) => (i % 11 === 3 ? pick(BN, i) : `${pick(i % 2 ? FEMALE : MALE, i * 7 + tag.length)} ${pick(FAMILY, i * 3 + tag.length)}`);

async function loginAs(identifier, password) {
  for (let i = 0; i < 20; i++) {
    const r = await api('/auth/login', { method: 'POST', body: { identifier, password } });
    if (r.s !== 429) return r;
    await sleep(6000);                                   // the gateway allows 10 sign-ins a minute
  }
  throw new Error('sign-in rate limit');
}

const CENTERS = [
  { name: 'Bright Future Coaching', slug: 'bright-future', plan: 'basic', phone: '01700000021', students: 92, teachers: 4, batches: 7, district: 'Dhaka', models: ['class_based'] },
  { name: 'Sunrise Academy', slug: 'sunrise-academy', plan: 'standard', phone: '01700000022', students: 140, teachers: 12, batches: 16, district: 'Chattogram', models: ['class_based', 'multi_branch'], branches: 1 },
  { name: 'Elite Institute', slug: 'elite-institute', plan: 'premium', phone: '01700000023', students: 60, teachers: 8, batches: 10, district: 'Sylhet', models: ['class_based', 'multi_branch'] },
  { name: 'Home Tutor Rafiq', slug: 'home-tutor-rafiq', plan: 'trial', phone: '01700000024', students: 27, teachers: 2, batches: 3, district: 'Khulna', type: 'solo_tutor', models: ['subject_based'] },
  { name: 'Old Town Coaching', slug: 'old-town-coaching', plan: 'legacy', phone: '01700000025', students: 42, teachers: 3, batches: 5, district: 'Rajshahi', models: ['class_based'] },
];

async function fill(tk, o, tag) {
  let classes = must(await api('/classes?limit=200', {}, tk), 'classes').data;
  let subjects = must(await api('/subjects?limit=200', {}, tk), 'subjects').data;
  if (!classes.length) { for (const n of ['Class 8', 'Class 9', 'Class 10']) await api('/classes', { method: 'POST', body: { name: n } }, tk); classes = must(await api('/classes?limit=200', {}, tk), 'classes').data; }   // a center without the starter structure
  if (!subjects.length) { for (const n of SUBJECTS.slice(0, 5)) await api('/subjects', { method: 'POST', body: { name: n } }, tk); subjects = must(await api('/subjects?limit=200', {}, tk), 'subjects').data; }
  const cls = ['Class 8', 'Class 9', 'Class 10'].map((n) => classes.find((c) => c.name === n)).filter(Boolean);
  if (!cls.length || !subjects.length) throw new Error('the center has no classes/subjects (starter structure missing)');
  const have = (await api('/students?limit=1', {}, tk)).b?.meta?.total ?? 0;
  const need = Math.max(0, o.students - have);
  if (need > 0) {                                        // students + a guardian each, by CSV import (the real import path)
    const rows = Array.from({ length: need }, (_, i) => {
      const k = have + i; const name = person(k, tag);
      return [name, `0171${String(1000000 + k + tag.length * 997).padStart(7, '0')}`, k % 2 ? 'female' : 'male', pick(cls, k).name, `${pick(FAMILY, k)} ${pick(['Sr', 'Guardian', 'Parent'], k)}`, `0172${String(2000000 + k + tag.length * 991).padStart(7, '0')}`, k % 2 ? 'mother' : 'father'].join(',');
    });
    for (let off = 0; off < rows.length; off += 400) {   // chunks under any plan's rows-per-file limit
      const part = 'name,phone,gender,class,guardian_name,guardian_phone,guardian_relation\n' + rows.slice(off, off + 400).join('\n');
      const job = must(await api('/students/import', { method: 'POST', body: { content: part, file_name: 'seed.csv' } }, tk), 'import students');
      for (let i = 0; i < 300; i++) { const j = (await api(`/import-jobs/${job.id}`, {}, tk)).b; if (j.status === 'done' || j.status === 'failed') break; await sleep(500); }
    }
  }
  if (((await api('/teachers?limit=1', {}, tk)).b?.meta?.total ?? 0) < o.teachers) {
    const sub = (i) => pick(subjects, i).name;
    const csv = 'name,phone,email,qualification,employment_type,subjects\n' + Array.from({ length: o.teachers }, (_, i) => `${pick(['Mr', 'Ms', 'Dr'], i)} ${pick(FAMILY, i + 4)} ${pick(MALE.concat(FEMALE), i + 2)},0173${String(3000000 + i + tag.length * 983).padStart(7, '0')},teacher${i}@${tag}.example.test,${pick(['MSc', 'BSc', 'MA'], i)} ${sub(i)},${pick(['full_time', 'part_time', 'visiting'], i)},${sub(i)}`).join('\n');
    const job = must(await api('/teachers/import', { method: 'POST', body: { content: csv, file_name: 'seed-teachers.csv' } }, tk), 'import teachers');
    for (let i = 0; i < 100; i++) { const j = (await api(`/import-jobs/${job.id}`, {}, tk)).b; if (j.status === 'done' || j.status === 'failed') break; await sleep(400); }
  }
  const teachers = (await api('/teachers?limit=100', {}, tk)).b.data;
  const existing = (await api('/batches?limit=200', {}, tk)).b.data.length;
  for (let i = existing; i < o.batches; i++) {
    const c = pick(cls, i); const s = pick(subjects, i);
    const b = await api('/batches', { method: 'POST', body: { name: `${c.name} ${s.name} ${pick(['Morning', 'Evening', 'Weekend'], i)}`, code: `${tag.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, '0')}`, class_id: c.id, subject_ids: [s.id], capacity: 30 } }, tk);
    if (b.s >= 300) continue;
    await api(`/batches/${b.b.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);   // may hit the plan's open-batch limit: that is fine
    if (teachers.length) await api(`/batches/${b.b.id}/teachers`, { method: 'PUT', body: { teachers: [{ teacher_id: pick(teachers, i).id, subject_id: s.id }] } }, tk);
  }
  const batches = (await api('/batches?limit=200&status=open', {}, tk)).b.data;
  const students = (await api('/students?limit=100', {}, tk)).b.data;
  const enrolled = (await api('/enrollments?limit=1&status=approved', {}, tk)).b?.meta?.total ?? 0;
  if (batches.length && enrolled === 0) {
    for (const [i, s] of students.slice(0, Math.min(40, students.length)).entries()) {
      const e = await api('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: pick(batches, i).id } }, tk);
      if (e.s < 300) await api(`/enrollments/${e.b.id}/approve`, { method: 'POST', body: {} }, tk);
    }
  }
  const n = (await api('/students?limit=1', {}, tk)).b?.meta?.total;
  const t = (await api('/teachers?limit=1', {}, tk)).b?.meta?.total;
  return { students: n, teachers: t, batches: batches.length };
}

const plat = must(await loginAs('admin@smartcoaching.local', 'Admin12345'), 'platform sign-in').access_token;
const plans = must(await api('/platform/plans', {}, plat), 'plans').data;
console.log(`plans in the catalog: ${plans.map((p) => `${p.code}${p.is_active ? '' : ' (hidden)'}`).join(', ')}`);

for (const o of CENTERS) {
  const tag = o.slug.split('-')[0];
  const exists = (await api(`/platform/tenants?q=${o.slug}&limit=5`, {}, plat)).b?.data?.find((t) => t.slug === o.slug);
  let id = exists?.id;
  if (!id) {
    const reg = await api('/tenants/register', { method: 'POST', body: {
      tenant_type: o.type ?? 'coaching_center', name: o.name, slug: o.slug, business_models: o.models, mediums: ['bangla', 'english_version'], curricula: ['nctb'], phone: o.phone,
      address: { district: o.district }, default_locale: 'en', starter_template: 'nctb', plan_code: o.plan === 'legacy' ? 'trial' : o.plan,
      owner: { display_name: `${o.name} Owner`, phone: o.phone, email: `owner@${o.slug}.example.test`, password: PW } } });
    if (reg.s >= 300) { console.log(`✗ ${o.name}: ${reg.s} ${JSON.stringify(reg.b).slice(0, 200)}`); continue; }
    id = reg.b.tenant.id;
    must(await api(`/platform/tenants/${id}/approve`, { method: 'POST', body: {} }, plat), 'approve');
    if (o.plan === 'legacy') must(await api(`/platform/tenants/${id}/plan`, { method: 'PUT', body: { plan_code: 'legacy', plan_expires_at: new Date(Date.now() + 20 * 86400000).toISOString() } }, plat), 'assign legacy plan');
  }
  const tk = must(await loginAs(o.phone, PW), `sign-in ${o.name}`).access_token;
  const r = await fill(tk, o, tag);
  console.log(`✓ ${o.name.padEnd(24)} plan ${o.plan.padEnd(9)} students ${String(r.students).padStart(4)}  teachers ${String(r.teachers).padStart(3)}  open batches ${String(r.batches).padStart(3)}${exists ? '  (already existed — topped up)' : ''}`);
}

// the existing demo center (dev seed) gets people too
const demo = await loginAs('01700000001', PW);
if (demo.s === 200) {
  const r = await fill(demo.b.access_token, { students: 30, teachers: 5, batches: 4 }, 'demo').catch((e) => ({ error: String(e).slice(0, 160) }));
  console.log('✓ Demo Coaching Center (01700000001):', JSON.stringify(r));
} else console.log('· demo center owner could not sign in — skipped');

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Portal logins with known passwords (students and guardians), and one family in TWO centers (one login, a card per center), each with upcoming classes.
//   student   nila@example.test      / Demo12345  → enrolled in Bright Future AND Sunrise Academy (choose a center after signing in)
//   guardian  guardian@example.test  / Demo12345  → child Rafi in Bright Future, child Mim in Sunrise Academy
// The invitation codes are read from Notify's dev log (docker), because @example.test addresses are never really mailed.
// ---------------------------------------------------------------------------------------------------------------------------------------------------
const PORTAL = [
  { slug: 'bright-future', phone: '01700000021', name: 'Bright Future Coaching', child: 'Demo Child Rafi' },
  { slug: 'sunrise-academy', phone: '01700000022', name: 'Sunrise Academy', child: 'Demo Child Mim' },
];
const STUDENT_MAIL = 'nila@example.test', GUARDIAN_MAIL = 'guardian@example.test';
const { execSync } = await import('node:child_process');
const usedCodes = new Set();       // docker's --since works in whole seconds: never take a code twice
async function inviteCode(since) {
  for (let i = 0; i < 40; i++) {
    let out = ''; try { out = execSync(`docker logs sc-notify-app-1 --since ${since} 2>&1 | grep -E 'email.skipped_reserved_address' || true`, { encoding: 'utf8' }); } catch { return null; }
    for (const l of out.split('\n').filter(Boolean).reverse()) { const m = l.match(/code\\*"\s*:\s*\\*"(\d{6})/); if (m && !usedCodes.has(m[1])) { usedCodes.add(m[1]); return m[1]; } }
    await sleep(750);
  }
  return null;
}
const dhaka = (d = new Date()) => new Date(d.getTime() + 6 * 3600_000);
const dateOf = (d) => d.toISOString().slice(0, 10);

async function portalCenter(c) {
  const tk = must(await loginAs(c.phone, PW), `sign-in ${c.name}`).access_token;
  const classes = must(await api('/classes?limit=200', {}, tk), 'classes').data; const cls = classes.find((x) => x.name === 'Class 9') ?? classes[0];
  const subjects = must(await api('/subjects?limit=200', {}, tk), 'subjects').data;
  // a dedicated teacher and batch, so the weekly classes never collide with the random seed data
  let teacher = (await api('/teachers?q=Portal%20Demo&limit=5', {}, tk)).b.data.find((t) => t.name.startsWith('Portal Demo'));
  if (!teacher) teacher = must(await api('/teachers', { method: 'POST', body: { name: 'Portal Demo Teacher', email: `teacher.${c.slug}@example.test`, subject_ids: subjects.slice(0, 1).map((s) => s.id) } }, tk), 'teacher');
  let batch = (await api('/batches?q=Portal%20Demo&limit=5', {}, tk)).b.data.find((b) => b.name.startsWith('Portal Demo'));
  if (!batch) {
    batch = must(await api('/batches', { method: 'POST', body: { name: 'Portal Demo Batch', code: `PD-${c.slug.slice(0, 3).toUpperCase()}`, class_id: cls.id, capacity: 30, subject_ids: subjects.slice(0, 1).map((s) => s.id) } }, tk), 'batch');
    must(await api(`/batches/${batch.id}/status`, { method: 'POST', body: { status: 'open' } }, tk), 'open batch');
    await api(`/batches/${batch.id}/teachers`, { method: 'PUT', body: { teachers: [{ teacher_id: teacher.id }] } }, tk);
  }
  const rules = (await api(`/batches/${batch.id}/schedule-rules`, {}, tk)).b.data ?? [];
  if (!rules.length) for (const [weekday, from, to] of [[6, '16:00', '17:00'], [1, '17:00', '18:00'], [3, '17:00', '18:00']])        // Sat, Mon, Wed
    await api(`/batches/${batch.id}/schedule-rules`, { method: 'POST', body: { weekday, start_time: from, end_time: to, teacher_id: teacher.id, valid_from: dateOf(dhaka()) } }, tk);
  await api(`/batches/${batch.id}/schedule/generate`, { method: 'POST', body: { from: dateOf(dhaka()), to: dateOf(new Date(dhaka().getTime() + 28 * 86400_000)) } }, tk);
  const enroll = async (s) => { const e = await api('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: batch.id } }, tk); if (e.s < 300) await api(`/enrollments/${e.b.id}/approve`, { method: 'POST', body: {} }, tk); };
  const find = async (q) => (await api(`/students?q=${encodeURIComponent(q)}&limit=5`, {}, tk)).b.data.find((s) => s.name === q);
  let nila = await find('Demo Student Nila');
  if (!nila) { nila = must(await api('/students', { method: 'POST', body: { name: 'Demo Student Nila', email: STUDENT_MAIL, class_id: cls.id } }, tk), 'student'); await enroll(nila); }
  let kid = await find(c.child);
  if (!kid) { kid = must(await api('/students', { method: 'POST', body: { name: c.child, class_id: cls.id, guardian: { name: 'Demo Guardian', email: GUARDIAN_MAIL, relation: 'mother' } } }, tk), 'child'); await enroll(kid); }
  const guardian = (await api(`/students/${kid.id}`, {}, tk)).b.guardians?.[0];
  return { tk, nila, kid, guardian };
}

console.log('\nPortal logins:');
const done = [];
for (const c of PORTAL) { try { done.push({ ...c, ...(await portalCenter(c)) }); } catch (e) { console.log(`✗ portal data for ${c.name}: ${String(e).slice(0, 200)}`); } }
// one invitation per person and center; accepting the second one with the same password joins the first account (one login, several centers)
for (const [who, mail, pick] of [['student', STUDENT_MAIL, (d) => `/students/${d.nila.id}/invite`], ['guardian', GUARDIAN_MAIL, (d) => (d.guardian ? `/guardians/${d.guardian.id}/invite` : null)]]) {
  for (const d of done) {
    const url = pick(d); if (!url) continue;
    const since = new Date(Date.now() - 1000).toISOString();
    const inv = await api(url, { method: 'POST', body: {} }, d.tk);
    if (inv.b?.code === 'ACCOUNT_ACTIVE') { console.log(`· ${who} already has a login in ${d.name}`); continue; }
    if (inv.s !== 200) { console.log(`✗ invite ${who} in ${d.name}: HTTP ${inv.s} ${JSON.stringify(inv.b).slice(0, 120)}`); continue; }
    const code = await inviteCode(since);
    if (!code) { console.log(`✗ no invitation code found in Notify's log for ${who} in ${d.name} (is docker running with sc-notify-app-1?)`); continue; }
    const r = await api('/auth/invite/accept', { method: 'POST', body: { identifier: mail, otp: code, password: PW, tenant_slug: d.slug } });
    console.log(`${r.s === 204 ? '✓' : '✗'} ${who} joined ${d.name}${r.s === 204 ? '' : ` (HTTP ${r.s} ${JSON.stringify(r.b).slice(0, 120)})`}`);
  }
}
console.log(`\n  Student   ${STUDENT_MAIL.padEnd(24)} / ${PW}   (in ${PORTAL.map((c) => c.name).join(' and ')})  → http://localhost:3200/login`);
console.log(`  Guardian  ${GUARDIAN_MAIL.padEnd(24)} / ${PW}   (Rafi in Bright Future, Mim in Sunrise Academy)`);
console.log('  Upcoming classes: Saturday 16:00, Monday and Wednesday 17:00 for the next 4 weeks, in each center\'s "Portal Demo Batch".');

console.log('\nDone. Platform admin: admin@smartcoaching.local / Admin12345 → http://localhost:3100/platform (Centers, Plans).');
