'use client';
import { ShowMore } from '@/components/ui/pager';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiBlob, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, Pill } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';
import { TeacherAttendance } from './teacher-attendance';
import { downloadXlsx, printTable, type Cell } from '@/lib/export';
import { enqueue, flush, queued } from '@/lib/offline-queue';
import { Icon, IconChip, type IconName } from '@/components/ui/icon';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
const STATUSES = ['present', 'late', 'absent', 'excused', 'left_early'] as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const todayStr = () => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

// ======================================================= the sheet of one class
interface Row { id: string; name: string; student_code: string; status: string | null; method: string | null; absence_reason: string | null }
interface Roster { session: { id: string; batch_name: string }; window: { locked: boolean; not_open_yet: boolean }; counts: Record<string, number>; students: Row[] }

export function AttendanceSheet({ text, sessionId }: { text: C; sessionId: string }) {
  const a = text.att;
  const [r, setR] = useState<Roster | null>(null);
  const [edit, setEdit] = useState<Record<string, { status: string; reason: string }>>({});
  const [ask, setAsk] = useState<{ id: string; status: string; reason: string } | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setR(await apiFetch<Roster>(`/sessions/${sessionId}/attendance`)); setEdit({}); } catch (e) { setError(errorText(text.errors, e)); }
  }, [sessionId, text]);
  useEffect(() => { void load(); }, [load]);

  async function save(rest?: string) {
    setBusy(true); setError(''); setOk('');
    try {
      const marks = Object.entries(edit).map(([student_id, v]) => ({ student_id, status: v.status, absence_reason: v.status === 'absent' || v.status === 'excused' ? v.reason || undefined : undefined }));
      if (!marks.length && !rest) { setBusy(false); return; }
      setR(await apiFetch<Roster>(`/sessions/${sessionId}/attendance`, { method: 'PUT', body: { marks: marks.length ? marks : undefined, rest } })); setEdit({}); setOk(a.saved);
    } catch (e) {
      // no internet: keep the marks on this device and send them when it is back
      if ((e as { code?: string }).code === 'NETWORK') { const m = Object.entries(edit).map(([student_id, v]) => ({ student_id, status: v.status, absence_reason: v.status === 'absent' || v.status === 'excused' ? v.reason || undefined : undefined })); enqueue(sessionId, m, rest); window.dispatchEvent(new Event('sc-att-queued')); setEdit({}); setOk(a.savedOffline); }
      else setError(errorText(text.errors, e));
    } finally { setBusy(false); }
  }
  async function sendCorrection() {
    if (!ask) return; setBusy(true); setError(''); setOk('');
    try { await apiFetch('/attendance/corrections', { method: 'POST', body: { session_id: sessionId, student_id: ask.id, requested_status: ask.status, reason: ask.reason } }); setOk(a.correctionSent); setAsk(null); }
    catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }
  if (!r) return <div className="mt-4">{error ? <Alert>{error}</Alert> : <SkeletonBlock label={text.common.loading} rows={4} />}</div>;
  const c = r.counts; const open = c.total - c.marked;
  return (
    <section className="mt-5 border-t border-line pt-4" aria-label={a.sheet}>
      <h3 className="text-sm font-medium">{a.sheet}</h3>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}{ok && <div className="mt-2"><Alert kind="success">{ok}</Alert></div>}
      {r.window.not_open_yet && <p className="mt-2 text-sm text-muted">{a.notOpen}</p>}
      {r.window.locked && <p className="mt-2 text-sm text-muted">{a.lockedHint}</p>}
      {c.total === 0 ? <p className="mt-2 text-sm text-muted">{a.noStudents}</p> : (
        <>
          <p className="mt-2 text-xs text-muted" id="att-summary">{fill(a.summary, { present: c.present, late: c.late, absent: c.absent, excused: c.excused, left: c.left_early ?? 0, open })}</p>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm">
            {r.students.map((s) => {
              const cur = edit[s.id]?.status ?? s.status ?? '';
              return (
                <li key={s.id} className="grid gap-2 px-3 py-2 sm:grid-cols-[1fr_auto_auto] sm:items-center" data-student={s.name}>
                  <span>{s.name} <span className="text-xs text-muted">{s.student_code}</span>{s.method === 'qr' && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">QR</span>}</span>
                  {!r.window.locked && !r.window.not_open_yet ? (
                    <>
                      <select aria-label={`${a.status}: ${s.name}`} className={input} value={cur} onChange={(e) => setEdit({ ...edit, [s.id]: { status: e.target.value, reason: edit[s.id]?.reason ?? s.absence_reason ?? '' } })}>
                        <option value="" disabled>{a.notMarked}</option>{STATUSES.map((k) => <option key={k} value={k}>{a.statuses[k]}</option>)}
                      </select>
                      {(cur === 'absent' || cur === 'excused') ? <input aria-label={`${a.reason}: ${s.name}`} placeholder={a.reason} maxLength={300} className={input} value={edit[s.id]?.reason ?? s.absence_reason ?? ''} onChange={(e) => setEdit({ ...edit, [s.id]: { status: cur, reason: e.target.value } })} /> : <span />}
                    </>
                  ) : (
                    <>
                      <span className="text-muted">{s.status ? a.statuses[s.status] : a.notMarked}</span>
                      {r.window.locked ? <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => setAsk({ id: s.id, status: s.status ?? 'present', reason: '' })}>{a.askCorrection}</Button> : <span />}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {!r.window.locked && !r.window.not_open_yet && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" className="h-9" disabled={busy || !Object.keys(edit).length} onClick={() => void save()}>{a.save}</Button>
              <Button type="button" variant="secondary" className="h-9" disabled={busy || open === 0} onClick={() => void save('present')}>{a.markRest}</Button>
            </div>
          )}
        </>
      )}
      {ask && (
        <div className="mt-3 grid gap-2 rounded-xl border border-line p-3 text-sm sm:grid-cols-[auto_1fr_auto]">
          <select aria-label={a.correctionTo} className={input} value={ask.status} onChange={(e) => setAsk({ ...ask, status: e.target.value })}>{STATUSES.map((k) => <option key={k} value={k}>{a.statuses[k]}</option>)}</select>
          <input aria-label={a.correctionReason} placeholder={a.correctionReason} maxLength={300} className={input} value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} />
          <span className="flex gap-2"><Button type="button" className="h-10" disabled={busy || ask.reason.trim().length < 3} onClick={() => void sendCorrection()}>{a.sendCorrection}</Button><Button type="button" variant="ghost" className="h-10" onClick={() => setAsk(null)}>{text.sch.close}</Button></span>
        </div>
      )}
    </section>
  );
}

// ======================================================= the attendance page
type Tab = 'scan' | 'corrections' | 'reports' | 'teachers' | 'cards';
const TAB_ICON: Record<Tab, IconName> = { scan: 'qr', corrections: 'pencil', reports: 'chart', teachers: 'teacher', cards: 'user' };
/** Marks taken without internet wait on this device; this strip shows how many and sends them when the connection is back. */
export function OfflineStrip({ text }: { text: C }) {
  const a = text.att;
  const [n, setN] = useState(0); const [msg, setMsg] = useState('');
  const sync = useCallback(async () => {
    if (!queued()) { setN(0); return; }
    const r = await flush(async (d) => { await apiFetch(`/sessions/${d.sessionId}/attendance`, { method: 'PUT', body: { marks: d.marks.length ? d.marks : undefined, rest: d.rest } }); });
    setN(r.left); if (r.sent) setMsg(a.uploaded.replace('{n}', String(r.sent))); if (r.failed) setMsg(a.uploadFailed.replace('{n}', String(r.failed)));
  }, [a]);
  useEffect(() => {
    setN(queued()); void sync();
    const again = () => { setN(queued()); void sync(); };
    window.addEventListener('online', again); window.addEventListener('sc-att-queued', again);
    const h = setInterval(again, 30_000);
    return () => { window.removeEventListener('online', again); window.removeEventListener('sc-att-queued', again); clearInterval(h); };
  }, [sync]);
  if (!n && !msg) return null;
  return (
    <p role="status" id="offline-strip" className="rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
      {n ? a.waiting.replace('{n}', String(n)) : msg}{n > 0 && <button type="button" className="ml-3 underline" onClick={() => void sync()}>{a.uploadNow}</button>}
    </p>
  );
}

export function AttendancePage({ text, perms }: { text: C; perms?: string[] }) {
  const a = text.att; void perms;
  const [tab, setTab] = useState<Tab>('scan');
  return (
    <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold"><IconChip name="checkCircle" />{a.title}</h1><p className="mt-1 text-sm text-muted">{a.sub}</p></div></div>
      <div role="tablist" className="flex flex-wrap gap-1">
        {(['scan', 'corrections', 'reports', 'teachers', 'cards'] as Tab[]).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} id={`att-tab-${k}`} onClick={() => setTab(k)} className={`h-9 rounded-full px-4 text-sm ${tab === k ? 'bg-accent text-white' : 'border border-line hover:border-accent'}`}><span className="inline-flex items-center gap-1.5"><Icon name={TAB_ICON[k]} className="h-3.5 w-3.5" />{a.tabs[k]}</span></button>
        ))}
      </div>
      {tab === 'scan' && <Scan text={text} />}
      {tab === 'corrections' && <Corrections text={text} />}
      {tab === 'reports' && <Reports text={text} />}
      {tab === 'teachers' && <TeacherAttendance text={text} />}
      {tab === 'cards' && <Cards text={text} />}
    </div>
  );
}

// ---- scanner: camera when the browser has BarcodeDetector, otherwise type the code
interface ScanResult { duplicate: boolean; status: string; student: { name: string }; class: { session_id: string } }
function Scan({ text }: { text: C }) {
  const a = text.att;
  const [code, setCode] = useState(''); const [log, setLog] = useState<{ ok: boolean; msg: string }[]>([]); const [choices, setChoices] = useState<{ token: string; items: { session_id: string; message: string }[] } | null>(null);
  const [cam, setCam] = useState(false); const video = useRef<HTMLVideoElement>(null); const last = useRef({ token: '', at: 0 });
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window;

  const submit = useCallback(async (token: string, session_id?: string) => {
    try {
      const r = await apiFetch<ScanResult>('/attendance/scan', { method: 'POST', body: { token, session_id } });
      setChoices(null); setLog((l) => [{ ok: true, msg: fill(r.duplicate ? a.scanDuplicate : a.scanOk, { name: r.student.name, status: a.statuses[r.status] ?? r.status }) }, ...l].slice(0, 12));
    } catch (e) {
      const err = e as { code?: string; errors?: { field?: string; message: string }[] };
      if (err.code === 'AMBIGUOUS_CLASS' && err.errors?.length) { setChoices({ token, items: err.errors.map((x) => ({ session_id: x.message.split(' · ')[0], message: x.message.split(' · ').slice(1).join(' · ') })) }); setLog((l) => [{ ok: false, msg: errorText(text.errors, e) }, ...l].slice(0, 12)); return; }
      setLog((l) => [{ ok: false, msg: errorText(text.errors, e) }, ...l].slice(0, 12));
    }
  }, [a, text]);

  useEffect(() => {
    if (!cam || !supported) return;
    let stop = false; let stream: MediaStream | undefined; let timer: ReturnType<typeof setInterval> | undefined;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (video.current) { video.current.srcObject = stream; await video.current.play(); }
        const Det = (window as unknown as { BarcodeDetector: new (o: object) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        const det = new Det({ formats: ['qr_code'] });
        timer = setInterval(async () => {
          if (stop || !video.current) return;
          const found = await det.detect(video.current).catch(() => []);
          const v = found[0]?.rawValue; if (!v) return;
          if (v === last.current.token && Date.now() - last.current.at < 4000) return;     // the same card held in front of the camera
          last.current = { token: v, at: Date.now() }; void submit(v);
        }, 500);
      } catch { setCam(false); setLog((l) => [{ ok: false, msg: a.noCamera }, ...l]); }
    })();
    return () => { stop = true; if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [cam, supported, submit, a.noCamera]);

  return (
    <Card>
      <p className="text-sm text-muted">{a.scanHint}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm"><span className="text-muted">{a.codeLabel}</span><input id="scan-code" className={`${input} w-72`} value={code} onChange={(e) => setCode(e.target.value.trim())} onKeyDown={(e) => { if (e.key === 'Enter' && code) { void submit(code); setCode(''); } }} /></label>
        <Button type="button" className="h-10" disabled={!code} onClick={() => { void submit(code); setCode(''); }}>{a.markCode}</Button>
        {supported ? <Button type="button" variant="secondary" className="h-10" onClick={() => setCam(!cam)}>{cam ? a.scanStop : a.scanStart}</Button> : <span className="text-xs text-muted">{a.noCamera}</span>}
      </div>
      {cam && <video ref={video} className="mt-3 max-h-64 rounded-xl border border-line" muted playsInline />}
      {choices && (
        <div className="mt-3 rounded-xl border border-line p-3 text-sm"><p className="font-medium">{a.chooseClass}</p>
          <div className="mt-2 flex flex-wrap gap-2">{choices.items.map((c) => <Button key={c.session_id} type="button" variant="secondary" className="h-9" onClick={() => void submit(choices.token, c.session_id)}>{c.message}</Button>)}</div>
        </div>
      )}
      <h3 className="mt-4 text-sm font-medium">{a.recent}</h3>
      <ul className="mt-2 grid gap-1 text-sm" id="scan-log">{log.map((l, i) => <li key={i} className={l.ok ? 'text-success' : 'text-danger'}>{l.msg}</li>)}</ul>
    </Card>
  );
}

// ---- corrections queue
interface Corr { id: string; student_name: string; student_code: string; batch_name: string; date: string; old_status: string | null; requested_status: string; reason: string; status: string; decision_note: string | null }
function Corrections({ text }: { text: C }) {
  const a = text.att;
  const [shown, setShown] = useState(10); const [filter, setFilter] = useState('pending'); const [rows, setRows] = useState<Corr[]>([]); const [note, setNote] = useState<Record<string, string>>({});
  const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const load = useCallback(async () => { try { setRows((await apiFetch<{ data: Corr[] }>(`/attendance/corrections?status=${filter}`)).data); } catch (e) { setError(errorText(text.errors, e)); } }, [filter, text]);
  useEffect(() => { void load(); }, [load]);
  async function decide(id: string, yes: boolean) {
    setError(''); setOk('');
    try { await apiFetch(`/attendance/corrections/${id}/${yes ? 'approve' : 'reject'}`, { method: 'POST', body: { note: note[id] || undefined } }); setOk(yes ? a.approved : a.rejected); await load(); } catch (e) { setError(errorText(text.errors, e)); }
  }
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">{a.corrTitle}</h2>
        <select aria-label={a.corrTitle} className={input} value={filter} onChange={(e) => setFilter(e.target.value)}>{Object.entries(a.corrFilter).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}{ok && <div className="mt-2"><Alert kind="success">{ok}</Alert></div>}
      {rows.length === 0 ? <p className="mt-3 text-sm text-muted">{a.corrNone}</p> : (
        <>
        <ul className="mt-3 divide-y divide-line text-sm">
          {rows.slice(0, shown).map((k) => (
            <li key={k.id} className="grid gap-2 py-3 lg:grid-cols-[1fr_auto] lg:items-center" data-correction={k.student_name}>
              <div><p className="font-medium">{k.student_name} <span className="text-xs text-muted">{k.student_code}</span> · {k.batch_name} · {k.date}</p>
                <p>{a.from}: {k.old_status ? a.statuses[k.old_status] : a.notMarked} → {a.to}: <strong>{a.statuses[k.requested_status]}</strong></p><p className="text-muted">{k.reason}</p></div>
              {k.status === 'pending' ? (
                <div className="flex flex-wrap gap-2"><input aria-label={a.note} placeholder={a.note} maxLength={300} className={`${input} w-full sm:w-48`} value={note[k.id] ?? ''} onChange={(e) => setNote({ ...note, [k.id]: e.target.value })} />
                  <Button type="button" className="h-10" onClick={() => void decide(k.id, true)}>{a.approve}</Button><Button type="button" variant="ghost" className="h-10 !text-danger" onClick={() => void decide(k.id, false)}>{a.reject}</Button></div>
              ) : <span className="text-muted">{a.corrFilter[k.status]}{k.decision_note ? ` — ${k.decision_note}` : ''}</span>}
            </li>
          ))}
        </ul>
        <ShowMore shown={shown} total={rows.length} onMore={setShown} label={text.common.pg.showMore} />
        </>
      )}
    </Card>
  );
}

// ---- reports: one batch, plus the "low attendance" list
interface BatchRep { classes_held: number; data: { student_id: string; name: string; student_code: string; present: number; late: number; left_early: number; absent: number; excused: number; attended: number; percent: number | null }[] }
interface LowRep { threshold: number; data: { student_id: string; name: string; classes: number; attended: number; absent: number; percent: number }[] }
function Reports({ text }: { text: C }) {
  const a = text.att;
  const [batchLabel, setBatchLabel] = useState(''); const [batch, setBatch] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [rep, setRep] = useState<BatchRep | null>(null); const [low, setLow] = useState<LowRep | null>(null); const [error, setError] = useState('');
  useEffect(() => { apiFetch<LowRep>('/reports/attendance/low').then(setLow).catch(() => undefined); }, []);
  const qs = () => [`batch_id=${batch}`, from && `from=${from}`, to && `to=${to}`].filter(Boolean).join('&');
  async function show() { setError(''); try { setRep(await apiFetch<BatchRep>(`/reports/attendance/batch?${qs()}`)); } catch (e) { setError(errorText(text.errors, e)); } }
  async function csv() {
    try { const { blob, filename } = await apiBlob(`/reports/attendance/batch?${qs()}&format=csv`); const url = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = url; l.download = filename; document.body.appendChild(l); l.click(); l.remove(); URL.revokeObjectURL(url); }
    catch (e) { setError(errorText(text.errors, e)); }
  }
  const table = (): { header: string[]; rows: Cell[][] } | null => rep ? { header: [a.name, ...STATUSES.map((k) => a.statuses[k]), a.percent], rows: rep.data.map((r) => [r.name, ...STATUSES.map((k) => r[k]), r.percent]) } : null;
  const batchName = () => batchLabel;
  async function xlsx() { const t = table(); if (!t) return; try { await downloadXlsx(`attendance-${batchName().replace(/[^\w-]+/g, '_')}.xlsx`, 'Attendance', t.header, t.rows); } catch (e) { setError(errorText(text.errors, e)); } }
  function pdf() { const t = table(); if (!t) return; if (!printTable(`${a.reportTitle} — ${batchName()}`, `${a.classesHeld}: ${rep?.classes_held ?? 0}${from || to ? ` · ${from} → ${to}` : ''}`, t.header, t.rows)) setError(a.popupBlocked); }
  return (
    <div className="grid gap-4">
      <Card>
        <h2 className="text-lg font-semibold">{a.reportTitle}</h2>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm"><span className="text-muted">{a.batch}</span><PickSelect id="rep-batch" label={a.batch} path="/batches" value={batch} onChange={(id, it) => { setBatch(id); setBatchLabel(it?.name ?? ''); }} empty={a.chooseBatch} searchLabel={text.common.pg.pick} /></label>
          <label className="grid gap-1 text-sm"><span className="text-muted">{a.range.from}</span><input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} max={todayStr()} /></label>
          <label className="grid gap-1 text-sm"><span className="text-muted">{a.range.to}</span><input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} max={todayStr()} /></label>
          <Button type="button" className="h-10" disabled={!batch} onClick={() => void show()}>{a.show}</Button>
          <Button type="button" variant="secondary" className="h-10" disabled={!batch} onClick={() => void csv()}>{a.exportCsv}</Button>
          <Button type="button" variant="secondary" className="h-10" id="rep-xlsx" disabled={!rep} onClick={() => void xlsx()}>{a.exportXlsx}</Button>
          <Button type="button" variant="secondary" className="h-10" id="rep-pdf" disabled={!rep} onClick={pdf}>{a.exportPdf}</Button>
        </div>
        {error && <div className="mt-2"><Alert>{error}</Alert></div>}
        {rep && (
          <div className="mt-3 overflow-x-auto"><p className="text-sm text-muted">{a.classesHeld}: {rep.classes_held}</p>
            <table className="mt-2 block w-full overflow-x-auto text-left text-sm" id="rep-table"><thead className="text-muted"><tr><th className="py-1">{a.name}</th>{STATUSES.map((k) => <th key={k}>{a.statuses[k]}</th>)}<th>{a.percent}</th></tr></thead>
              <tbody>{rep.data.map((r) => <tr key={r.student_id} className="border-t border-line"><td className="py-1">{r.name}</td>{STATUSES.map((k) => <td key={k} className="tabular-nums">{r[k]}</td>)}<td className="tabular-nums">{r.percent === null ? '—' : `${r.percent}%`}</td></tr>)}</tbody></table></div>
        )}
      </Card>
      <Card>
        <h2 className="text-lg font-semibold">{fill(a.lowTitle, { n: low?.threshold ?? 75 })}</h2>
        {!low || low.data.length === 0 ? <p className="mt-2 text-sm text-muted">{a.lowNone}</p> : (
          <ul className="mt-2 divide-y divide-line text-sm" id="low-list">{low.data.map((r) => <li key={r.student_id} className="flex justify-between py-2"><span>{r.name}</span><span className="tabular-nums text-danger">{r.attended}/{r.classes} · {r.percent}%</span></li>)}</ul>
        )}
      </Card>
    </div>
  );
}

// ---- ID cards
interface Card_ { name: string; student_code: string; class_name: string | null; center_name: string; qr_payload: string; qr_svg: string }
function Cards({ text }: { text: C }) {
  const a = text.att;
  const [q, setQ] = useState(''); const [found, setFound] = useState<{ id: string; name: string; student_code: string }[]>([]); const [card, setCard] = useState<Card_ | null>(null); const [sid, setSid] = useState(''); const [error, setError] = useState(''); const [ok, setOk] = useState('');
  useEffect(() => { if (q.trim().length < 2) { setFound([]); return; } const t = setTimeout(() => { apiFetch<Paged<{ id: string; name: string; student_code: string }>>(`/students?q=${encodeURIComponent(q.trim())}&limit=8`).then((r) => setFound(r.data)).catch(() => undefined); }, 250); return () => clearTimeout(t); }, [q]);
  async function open(id: string) { setError(''); setOk(''); try { setSid(id); setCard(await apiFetch<Card_>(`/students/${id}/id-card`)); } catch (e) { setError(errorText(text.errors, e)); } }
  async function replace() { if (!sid || !(await confirmAction(a.newCard))) return; try { await apiFetch(`/students/${sid}/qr-token`, { method: 'POST', body: {} }); await open(sid); setOk(a.cardReplaced); } catch (e) { setError(errorText(text.errors, e)); } }
  return (
    <Card>
      <h2 className="text-lg font-semibold">{a.cardTitle}</h2><p className="mt-1 text-sm text-muted">{a.cardHint}</p>
      <input id="card-search" aria-label={a.cardSearch} placeholder={a.cardSearch} className={`${input} mt-3 w-full max-w-sm`} value={q} onChange={(e) => setQ(e.target.value)} />
      {found.length > 0 && <ul className="mt-2 max-w-sm divide-y divide-line rounded-lg border border-line text-sm">{found.map((s) => <li key={s.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-accent-soft" onClick={() => void open(s.id)}>{s.name} <span className="text-xs text-muted">{s.student_code}</span></button></li>)}</ul>}
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}{ok && <div className="mt-2"><Alert kind="success">{ok}</Alert></div>}
      {card && (
        <div className="mt-4 flex flex-wrap items-start gap-4">
          <div id="id-card" className="w-64 rounded-2xl border border-line bg-white p-4 text-center text-black print:border-black">
            <p className="text-xs uppercase tracking-wide text-neutral-500">{card.center_name}</p><p className="mt-1 text-lg font-semibold">{card.name}</p><p className="text-sm text-neutral-600">{card.student_code}{card.class_name ? ` · ${card.class_name}` : ''}</p>
            <div className="mx-auto mt-3 h-44 w-44" aria-label="QR" dangerouslySetInnerHTML={{ __html: card.qr_svg }} />
            <p className="mt-2 break-all font-mono text-[10px] text-neutral-500">{card.qr_payload}</p>
          </div>
          <div className="grid gap-2"><Button type="button" className="h-9" onClick={() => window.print()}>{a.print}</Button><Button type="button" variant="ghost" className="h-9 !text-danger" onClick={() => void replace()}>{a.newCard}</Button></div>
        </div>
      )}
    </Card>
  );
}
