// Load test (M4 task 4.16): 500 students scan their ID cards at the start of one class. Pass = every scan is accepted exactly once, the whole rush
// finishes well inside 5 minutes, and a repeat scan of every card changes nothing. Throw-away "E2E Scan Load …" center (removed by cleanup.sh). API only. Needs a gateway limit above 300/min for the SETUP calls (RATE_LIMIT_GENERAL=20000 in services/gateway/.env, then restore it); the scans alone need only ~100/min.
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const API = 'http://localhost:4100/api/v1'; const N = Number(process.env.SCANS ?? 500); const CONC = Number(process.env.CONC ?? 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p, o = {}, t) => {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(API + p, { ...o, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) } });
    if (r.status === 429 && p.startsWith('/auth/')) { await sleep(5000); continue; }
    const x = await r.text(); let b = null; try { b = x ? JSON.parse(x) : null; } catch { b = x; }
    return { s: r.status, b };
  }
  throw new Error('rate limited');
};
const pool = async (items, n, fn) => { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; };
const sfx = Date.now().toString(36).slice(-5); const phone = `0178${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`; const OWN = 'Owner12345x';
const dhaka = (d = new Date()) => new Date(d.getTime() + 6 * 3600_000); const hhmm = (ms) => dhaka(new Date(ms)).toISOString().slice(11, 16);

const plat = (await api('/auth/login', { method: 'POST', body: { identifier: 'admin@smartcoaching.local', password: 'Admin12345' } })).b.access_token;
const reg = (await api('/tenants/register', { method: 'POST', body: { tenant_type: 'coaching_center', name: `E2E Scan Load ${sfx}`, default_locale: 'en', plan_code: 'premium', owner: { display_name: 'Owner', phone, email: `owner${sfx}@example.test`, password: OWN } } })).b;
await api(`/platform/tenants/${reg.tenant.id}/approve`, { method: 'POST', body: {} }, plat);
const tk = (await api('/auth/login', { method: 'POST', body: { identifier: phone, password: OWN } })).b.access_token;
const maths = (await api('/subjects', { method: 'POST', body: { name: `Maths ${sfx}` } }, tk)).b;
const cls = (await api('/classes', { method: 'POST', body: { name: `Load ${sfx}` } }, tk)).b;
const teacher = (await api('/teachers', { method: 'POST', body: { name: `Load Teacher ${sfx}`, subject_ids: [maths.id] } }, tk)).b;
const batch = (await api('/batches', { method: 'POST', body: { name: `Rush ${sfx}`, code: `RUSH-${sfx}`.toUpperCase(), class_id: cls.id, capacity: N + 10, subject_ids: [maths.id] } }, tk)).b; await api(`/batches/${batch.id}/status`, { method: 'POST', body: { status: 'open' } }, tk);
const t0 = Date.now();
const kids = await pool(Array.from({ length: N }, (_, i) => i), 10, async (i) => {
  const s = (await api('/students', { method: 'POST', body: { name: `Kid ${i} ${sfx}`, class_id: cls.id } }, tk)).b; if (!s?.id) return null;
  const e = (await api('/enrollments', { method: 'POST', body: { student_id: s.id, batch_id: batch.id } }, tk)).b; if (!e?.id) return null;
  await api(`/enrollments/${e.id}/approve`, { method: 'POST', body: {} }, tk);
  const c = (await api(`/students/${s.id}/id-card`, {}, tk)).b; return { id: s.id, qr: c.qr_payload };
});
check(`${N} enrolled students with ID cards created (${Math.round((Date.now() - t0) / 1000)} s)`, kids.every((k) => k?.qr), `${kids.filter((k) => !k?.qr).length} missing`);
const ses = await api('/sessions', { method: 'POST', body: { batch_id: batch.id, date: dhaka().toISOString().slice(0, 10), start_time: hhmm(Date.now() - 5 * 60_000), end_time: hhmm(Date.now() + 55 * 60_000), teacher_id: teacher.id } }, tk);
check('a class that is on right now exists', ses.s === 201, JSON.stringify(ses.b));

const lat = []; const t1 = Date.now();
const first = await pool(kids, CONC, async (k) => { const a = Date.now(); const r = await api('/attendance/scan', { method: 'POST', body: { token: k.qr, session_id: ses.b.id } }, tk); lat.push(Date.now() - a); return r; });
const secs = (Date.now() - t1) / 1000; lat.sort((a, b) => a - b); const p = (q) => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))];
console.log(`      ${N} scans in ${secs.toFixed(1)} s (${(N / secs).toFixed(1)}/s, concurrency ${CONC}); p50 ${p(0.5)} ms, p95 ${p(0.95)} ms, max ${lat[lat.length - 1]} ms`);
check('every scan is accepted', first.every((r) => r.s === 200 && !r.b?.duplicate), `${first.filter((r) => r.s !== 200).length} failed, e.g. ${JSON.stringify(first.find((r) => r.s !== 200)?.b)}`);
check('the whole rush takes well under 5 minutes', secs < 300, `${secs} s`);
check('p95 of a single scan is under 1 second', p(0.95) < 1000, `${p(0.95)} ms`);
const roster = (await api(`/sessions/${ses.b.id}/attendance`, {}, tk)).b;
check(`the roster has ${N} marked and none open`, roster.students.length === N && roster.students.every((s) => s.status && s.method === 'qr'), JSON.stringify(roster.counts));
const again = await pool(kids, CONC, (k) => api('/attendance/scan', { method: 'POST', body: { token: k.qr, session_id: ses.b.id } }, tk));
check('scanning every card a second time changes nothing (all "already marked")', again.every((r) => r.s === 200 && r.b?.duplicate === true), JSON.stringify(again.find((r) => !(r.s === 200 && r.b?.duplicate))?.b));
const bad = results.filter((x) => !x).length; console.log(`\n${results.length - bad}/${results.length} checks passed`); process.exit(bad ? 1 : 0);
