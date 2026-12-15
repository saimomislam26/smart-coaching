import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as path from 'node:path';
import { Pool } from 'pg';
import { loadEnv, runMigrations, withTenant } from '../src/lib';
import { addInbox, InboxController } from '../src/inbox/inbox';
import { buildHandlers } from '../src/email/handlers';
import { DeliveryLogController, logDelivery, purgeOldDeliveries, setDeliveryLogPool } from '../src/inbox/delivery-log';
import { TemplatesController } from '../src/email/templates.controller';

loadEnv();
const A = '11111111-1111-4111-8111-aaaaaaaaaaaa'; const B = '22222222-2222-4222-8222-bbbbbbbbbbbb';
const U1 = 'aaaaaaaa-0000-4000-8000-000000000001'; const U2 = 'aaaaaaaa-0000-4000-8000-000000000002'; const UB = 'bbbbbbbb-0000-4000-8000-000000000001';
let pool: Pool; let ctl: InboxController;
const claims = (sub: string, tenant: string | null = A) => ({ sub, tenant_id: tenant, user_type: 'student', roles: [], perms: [] }) as any;
const ev = () => crypto.randomUUID();
const put = (tenant: string, user: string, e = ev(), title = 'Class cancelled') => withTenant(pool, tenant, (db) => addInbox(db, tenant, e, user, { kind: 'class.cancelled', title, body: 'Maths is off', link: 'http://x.test/s' }));

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await runMigrations(pool, 'public', path.join(__dirname, '..', 'migrations'));
  await pool.query('TRUNCATE notifications');
  ctl = new InboxController(pool);
});
afterAll(async () => { await pool.query('TRUNCATE notifications'); await pool.end(); });

describe('inbox', () => {
  it('stores a message once per event and person (a retry does not double it)', async () => {
    const e = ev();
    expect(await put(A, U1, e)).toBe(true);
    expect(await put(A, U1, e)).toBe(false);
    expect((await ctl.count(claims(U1))).unread).toBe(1);
  });
  it('skips people without a login (no user id) and missing database', async () => {
    expect(await withTenant(pool, A, (db) => addInbox(db, A, ev(), null, { kind: 'k', title: 't' }))).toBe(false);
    expect(await addInbox(undefined, A, ev(), U1, { kind: 'k', title: 't' })).toBe(false);
  });
  it('shows only your own messages, newest first, with an unread count', async () => {
    await put(A, U1, ev(), 'Second'); await put(A, U2, ev(), 'For someone else');
    const r = await ctl.list(claims(U1));
    expect(r.data.map((x: any) => x.title)).toEqual(['Second', 'Class cancelled']);
    expect(r.unread).toBe(2); expect(r.data[0]).toMatchObject({ read: false, link: 'http://x.test/s' });
  });
  it('a center never sees another center\'s messages', async () => {
    await put(B, UB, ev(), 'Center B only');
    expect((await ctl.list(claims(UB, A))).data).toEqual([]);          // same user id, wrong center
    expect((await ctl.list(claims(UB, B))).data).toHaveLength(1);
  });
  it('marks one as read, then all; cannot touch someone else\'s', async () => {
    const first = (await ctl.list(claims(U1))).data[0];
    expect((await ctl.read(claims(U1), first.id)).read).toBe(true);
    expect((await ctl.count(claims(U1))).unread).toBe(1);
    await expect(ctl.read(claims(U2), first.id)).rejects.toMatchObject({ status: 404 });
    await expect(ctl.read(claims(U1), 'not-a-uuid')).rejects.toMatchObject({ status: 404 });
    expect((await ctl.readAll(claims(U1))).marked).toBe(1);
    expect((await ctl.count(claims(U1))).unread).toBe(0);
    expect((await ctl.count(claims(U2))).unread).toBe(1);
    expect((await ctl.list(claims(U1), 'true')).data).toEqual([]);
  });
  it('pages with limit and before', async () => {
    for (let i = 0; i < 3; i++) await put(A, U2, ev(), `n${i}`);
    const p1 = await ctl.list(claims(U2), undefined, '2');
    expect(p1.data).toHaveLength(2); expect(p1.next_before).not.toBeNull();
    const p2 = await ctl.list(claims(U2), undefined, '10', p1.next_before as any);
    expect(p2.data.length).toBeGreaterThan(0);
  });
  it('platform users (no center) have no inbox', () => { expect(() => ctl.count(claims(U1, null))).toThrow(); });
});

describe('class and attendance events fill the inbox', () => {
  const notice = (recipients: object[]) => ({ center_name: 'C', locale: 'en', student_name: 'Anika', reason: null, class: { id: 's', batch_name: 'Evening', subject_name: 'Maths', date: '2026-12-01', start_time: '16:00', end_time: '17:00', classroom_name: null, mode: 'offline', online_link: null, teacher_name: 'Karim' }, recipients });
  const fire = async (type: string, tenant: string, event: string, payload: object) => {
    const h = buildHandlers(null, { webApp: 'http://w.test', adminPanel: 'http://a.test' }, null).find((x) => x.pattern === type)!;
    await withTenant(pool, tenant, async (db) => { await h.handler({ event_id: event, type, version: 1, tenant_id: tenant, occurred_at: new Date().toISOString(), actor: null, request_id: 'r', payload } as any, db); });
  };
  it('cancelling a class lands in the inbox of every recipient with a login, once even when replayed', async () => {
    await pool.query('TRUNCATE notifications');
    const e = ev();
    const p = { notice: notice([{ email: 'a@x.test', name: 'Anika', role: 'student', user_id: U1 }, { email: 'm@x.test', name: 'Mum', role: 'guardian', user_id: U2 }, { email: 'n@x.test', name: 'No login', role: 'guardian', user_id: null }]) };
    await fire('session.cancelled', A, e, p); await fire('session.cancelled', A, e, p);
    expect((await ctl.count(claims(U1))).unread).toBe(1); expect((await ctl.count(claims(U2))).unread).toBe(1);
    const m = (await ctl.list(claims(U1))).data[0];
    expect(m.kind).toBe('class.cancelled'); expect(m.title.length).toBeGreaterThan(3);
  });
  it('an absence reaches the guardian\'s inbox', async () => {
    await pool.query('TRUNCATE notifications');
    await fire('attendance.absent', A, ev(), { notice: notice([{ email: 'm@x.test', name: 'Mum', role: 'guardian', user_id: U2 }]) });
    const m = (await ctl.list(claims(U2))).data[0];
    expect(m.kind).toBe('attendance.absent'); expect(m.body).toContain('Anika');
  });
});

describe('notification choices and batch announcements', () => {
  const sent: any[] = [];
  const fake = { async send(p: any) { sent.push(p); } };
  const fire = async (type: string, payload: object) => {
    const h = buildHandlers(fake as any, { webApp: 'http://w.test', adminPanel: 'http://a.test' }, null).find((x) => x.pattern === type)!;
    await withTenant(pool, A, async (db) => { await h.handler({ event_id: crypto.randomUUID(), type, version: 1, tenant_id: A, occurred_at: new Date().toISOString(), actor: null, request_id: 'r', payload } as any, db); });
  };
  const ann = (channels?: object, recipients?: object[]) => ({ notice: { center_name: 'C', locale: 'en', batch_name: 'Evening', title: 'Exam on Friday', message: 'Bring your calculator.', channels, recipients: recipients ?? [
    { email: 'a@x.test', name: 'Anika', role: 'student', user_id: U1 }, { email: 'm@x.test', name: 'Mum', role: 'guardian', user_id: null }, { email: null, name: 'Phone only', role: 'student', user_id: U2 }] } });

  it('an announcement reaches the inbox of people with a login and the email of people with an address (phone-only students get the inbox)', async () => {
    await pool.query('TRUNCATE notifications'); sent.length = 0;
    await fire('announcement.batch', ann());
    expect(sent.map((x) => x.to_email).sort()).toEqual(['a@x.test', 'm@x.test']);
    expect(sent[0].subject).toBe('Exam on Friday — Evening'); expect(sent[0].message).toContain('Bring your calculator.');
    expect((await ctl.list(claims(U1))).data[0]).toMatchObject({ kind: 'announcement.batch', title: 'Exam on Friday' });
    expect((await ctl.count(claims(U2))).unread).toBe(1);
  });
  it('email switched off: inbox only, nothing sent and nothing retried', async () => {
    await pool.query('TRUNCATE notifications'); sent.length = 0;
    await fire('announcement.batch', ann({ email: false, in_app: true }));
    expect(sent).toEqual([]); expect((await ctl.count(claims(U1))).unread).toBe(1);
  });
  it('in-app switched off: email only, no inbox rows', async () => {
    await pool.query('TRUNCATE notifications'); sent.length = 0;
    await fire('announcement.batch', ann({ email: true, in_app: false }));
    expect(sent).toHaveLength(2); expect((await ctl.count(claims(U1))).unread).toBe(0);
  });
  it('class and attendance notices follow the same choices', async () => {
    await pool.query('TRUNCATE notifications'); sent.length = 0;
    const notice = { center_name: 'C', locale: 'en', student_name: 'Anika', channels: { email: false, in_app: true }, class: { id: 's', batch_name: 'Evening', subject_name: null, date: '2026-12-01', start_time: '16:00', end_time: '17:00', classroom_name: null, mode: 'offline', online_link: null, teacher_name: 'K' }, recipients: [{ email: 'a@x.test', name: 'Anika', role: 'student', user_id: U1 }] };
    await fire('session.cancelled', { notice }); await fire('attendance.absent', { notice });
    expect(sent).toEqual([]); expect((await ctl.count(claims(U1))).unread).toBe(2);
  });
});

describe('delivery log', () => {
  const log = () => new DeliveryLogController(pool);
  const links = { webApp: 'http://w.test', adminPanel: 'http://a.test' };
  const notice = (rs: object[]) => ({ notice: { center_name: 'C', locale: 'en', batch_name: 'Evening', title: 'T1', message: 'M1', recipients: rs } });
  const run = async (tenant: string, sender: any, payload: object) => {
    const h = buildHandlers(sender, links, null).find((x) => x.pattern === 'announcement.batch')!;
    await withTenant(pool, tenant, async (db) => { await h.handler({ event_id: crypto.randomUUID(), type: 'announcement.batch', version: 1, tenant_id: tenant, occurred_at: new Date().toISOString(), actor: null, request_id: 'r', payload } as any, db); });
  };
  beforeAll(async () => { setDeliveryLogPool(pool); await pool.query('TRUNCATE delivery_log'); });
  afterAll(() => setDeliveryLogPool(null));

  it('records sent, skipped (email not set up) and failed attempts — masked, and failures survive the retry rollback', async () => {
    await run(A, { async send() {} }, notice([{ email: 'anika@x.test', name: 'Anika', role: 'student', user_id: null }]));
    await run(A, null, notice([{ email: 'mum@x.test', name: 'Mum', role: 'guardian', user_id: null }]));
    await expect(run(A, { async send() { throw new Error('EmailJS 412: Invalid grant'); } }, notice([{ email: 'dad@x.test', name: 'Dad', role: 'guardian', user_id: null }]))).rejects.toThrow();
    const r = await log().list(claims(U1), {});
    expect(r.counts).toEqual({ sent: 1, failed: 1, skipped: 1 });
    expect(r.data.map((x: any) => x.status).sort()).toEqual(['failed', 'sent', 'skipped']);
    const failed = r.data.find((x: any) => x.status === 'failed');
    expect(failed).toMatchObject({ recipient: 'd***@x.test', kind: 'announcement.batch', subject: 'T1 — Evening' }); expect(failed.reason).toContain('Invalid grant');
    expect(JSON.stringify(r.data)).not.toContain('dad@x.test');
  });
  it('filters by status and kind, pages, validates, and stays inside the center', async () => {
    expect((await log().list(claims(U1), { status: 'failed' })).data).toHaveLength(1);
    expect((await log().list(claims(U1), { status: 'failed' })).counts.sent).toBe(1);          // counts ignore the status filter
    expect((await log().list(claims(U1), { kind: 'attendance.' })).data).toHaveLength(0);
    expect((await log().list(claims(U1), { limit: '2', page: '2' })).data).toHaveLength(1);
    expect(() => log().list(claims(U1), { status: 'nope' })).toThrow(); expect(() => log().list(claims(U1), { from: 'yesterday' })).toThrow();
    expect((await log().list(claims(UB, B), {})).data).toEqual([]);
    expect(() => log().list(claims(U1, null), {})).toThrow();
  });
  it('walks the log newest to oldest with a cursor (no total), counting by status only on the first page', async () => {
    const first: any = await log().list(claims(U1), { paging: 'cursor', limit: '2' });
    expect(first.data).toHaveLength(2); expect(first.meta.total).toBeUndefined(); expect(first.meta.has_more).toBe(true); expect(first.counts).toEqual({ sent: 1, failed: 1, skipped: 1 });
    const next: any = await log().list(claims(U1), { paging: 'cursor', limit: '2', cursor: first.meta.next_cursor });
    expect(next.data).toHaveLength(1); expect(next.meta.has_more).toBe(false); expect(next.meta.next_cursor).toBeNull(); expect(next.counts).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(new Set([...first.data, ...next.data].map((x: any) => x.id)).size).toBe(3);
    expect(() => log().list(claims(U1), { paging: 'cursor', cursor: 'nonsense' })).toThrow();
  });
  it('without a tenant or pool nothing is written and nothing throws', async () => {
    await logDelivery({ tenantId: null, kind: 'k', recipient: 'x', subject: 's', status: 'sent' });
    setDeliveryLogPool(null); await logDelivery({ tenantId: A, kind: 'k', recipient: 'x', subject: 's', status: 'sent' }); setDeliveryLogPool(pool);
    expect((await log().list(claims(U1), {})).meta.total).toBe(3);
  });
});

describe('message templates', () => {
  const tpl = () => new TemplatesController(pool);
  const links = { webApp: 'http://w.test', adminPanel: 'http://a.test' };
  const mine = { subject: 'OFF: {class} on {when}', headline: 'No class today', message: 'Hi {name}, {class} is off because {reason}. See you soon, {center}.' };
  const sent: any[] = [];
  const notice = (locale: string) => ({ notice: { center_name: 'Bright', locale, reason: 'rain', class: { id: 's', batch_name: 'Evening', subject_name: 'Maths', date: '2026-12-01', start_time: '16:00', end_time: '17:00', classroom_name: null, mode: 'offline', online_link: null, teacher_name: 'K' }, recipients: [{ email: 'a@x.test', name: 'Anika', role: 'student', user_id: U1 }] } });
  const cancel = async (tenant: string, locale: string) => {
    const h = buildHandlers({ async send(p: any) { sent.push(p); } } as any, links, null).find((x) => x.pattern === 'session.cancelled')!;
    await withTenant(pool, tenant, async (db) => { await h.handler({ event_id: crypto.randomUUID(), type: 'session.cancelled', version: 1, tenant_id: tenant, occurred_at: new Date().toISOString(), actor: null, request_id: 'r', payload: notice(locale) } as any, db); });
  };
  beforeAll(async () => { await pool.query('TRUNCATE templates'); });

  it('lists every template with its placeholders, the starting text and no override yet', async () => {
    const r = await tpl().list(claims(U1));
    expect(r.data.map((x: any) => x.key)).toEqual(['class.cancelled', 'class.rescheduled', 'attendance.absent', 'attendance.low', 'attendance.monthly', 'announcement.batch']);
    expect(r.data[0]).toMatchObject({ variables: expect.arrayContaining(['name', 'class', 'when']), overrides: { en: null, bn: null } });
    expect(r.data[0].defaults.en.subject).toContain('{class}'); expect(r.samples.en.name).toBeTruthy();
  });
  it('saves wording per language, validates it, and refuses placeholders the template does not offer', async () => {
    const saved = await tpl().save(claims(U1), 'class.cancelled', 'en', mine);
    expect(saved).toMatchObject({ key: 'class.cancelled', locale: 'en', headline: 'No class today' });
    await expect(tpl().save(claims(U1), 'class.cancelled', 'en', { ...mine, message: 'Hello {student}' })).rejects.toMatchObject({ status: 422 });
    await expect(tpl().save(claims(U1), 'class.cancelled', 'en', { ...mine, subject: '' })).rejects.toMatchObject({ status: 422 });
    await expect(tpl().save(claims(U1), 'class.cancelled', 'en', { ...mine, message: 'x'.repeat(2001) })).rejects.toMatchObject({ status: 422 });
    await expect(tpl().save(claims(U1), 'nope', 'en', mine)).rejects.toMatchObject({ status: 404 });
    await expect(tpl().save(claims(U1), 'class.cancelled', 'fr', mine)).rejects.toMatchObject({ status: 404 });
    expect(() => tpl().list(claims(U1, null))).toThrow();
    expect((await tpl().list(claims(U1))).data[0].overrides.en).toMatchObject({ subject: mine.subject }); expect((await tpl().list(claims(U1))).data[0].overrides.bn).toBeNull();
  });
  it('previews a draft, the saved text or the starting text with sample values', async () => {
    const draft = await tpl().preview(claims(U1), 'class.cancelled', 'en', mine);
    expect(draft).toMatchObject({ source: 'draft', subject: 'OFF: Class 9 Maths on Tue 1 Dec, 16:00–17:00' }); expect(draft.message).toContain('Hi Anika Rahman');
    expect((await tpl().preview(claims(U1), 'class.cancelled', 'en', {})).source).toBe('saved');
    const def = await tpl().preview(claims(U1), 'class.cancelled', 'bn', {});
    expect(def.source).toBe('default'); expect(def.subject).toContain('নবম শ্রেণি গণিত');
    await expect(tpl().preview(claims(U1), 'class.cancelled', 'en', { subject: 'a', headline: 'b', message: '{bogus}' })).rejects.toMatchObject({ status: 422 });
  });
  it('a sent notice uses the center\'s wording (email and bell) only for that language; others keep the built-in text', async () => {
    sent.length = 0; await pool.query('TRUNCATE notifications');
    await cancel(A, 'en');
    expect(sent[0].subject).toBe('OFF: Evening · Maths on Tue 1 Dec, 16:00–17:00');
    expect(sent[0].message).toBe('Hi Anika, Evening · Maths is off because rain. See you soon, Bright.');
    expect(sent[0].action_url).toBe('http://w.test/student');                               // the button stays as built
    expect((await ctl.list(claims(U1))).data[0]).toMatchObject({ title: 'No class today' });
    sent.length = 0; await cancel(A, 'bn');
    expect(sent[0].subject).toContain('ক্লাস বাতিল');                                      // Bangla has no override: built-in text
  });
  it('another center is not affected, and resetting brings the built-in text back', async () => {
    sent.length = 0; await cancel(B, 'en');
    expect(sent[0].subject).toContain('Class cancelled');
    expect((await tpl().list(claims(UB, B))).data[0].overrides.en).toBeNull();
    await tpl().reset(claims(U1), 'class.cancelled', 'en');
    sent.length = 0; await cancel(A, 'en');
    expect(sent[0].subject).toContain('Class cancelled');
  });
  it('a placeholder with no value is simply empty', async () => {
    await tpl().save(claims(U1), 'class.cancelled', 'en', { subject: 'S {reason}|', headline: 'H', message: 'M {reason}' });
    sent.length = 0;
    const h = buildHandlers({ async send(p: any) { sent.push(p); } } as any, links, null).find((x) => x.pattern === 'session.cancelled')!;
    const n = notice('en'); (n.notice as any).reason = null;
    await withTenant(pool, A, async (db) => { await h.handler({ event_id: crypto.randomUUID(), type: 'session.cancelled', version: 1, tenant_id: A, occurred_at: new Date().toISOString(), actor: null, request_id: 'r', payload: n } as any, db); });
    expect(sent[0].subject).toBe('S |'); await tpl().reset(claims(U1), 'class.cancelled', 'en');
  });
});

describe('delivery log clean-up', () => {
  beforeAll(() => { setDeliveryLogPool(pool); });
  it('removes rows older than 90 days in every center and keeps recent ones', async () => {
    await pool.query('TRUNCATE delivery_log');
    for (const t of [A, B]) {
      await withTenant(pool, t, (db) => db.query(`INSERT INTO delivery_log (tenant_id, kind, recipient, subject, status, created_at) VALUES ($1,'class.cancelled','a***@x.test','old','sent', now() - interval '91 days'), ($1,'class.cancelled','a***@x.test','recent','sent', now() - interval '89 days')`, [t]));
    }
    expect(await purgeOldDeliveries(pool)).toBe(2);
    for (const t of [A, B]) expect((await withTenant(pool, t, (db) => db.query('SELECT subject FROM delivery_log'))).rows.map((r) => r.subject)).toEqual(['recent']);
  });
  it('without the clean-up switch nothing can be deleted across centers', async () => {
    await pool.query('TRUNCATE delivery_log');
    await withTenant(pool, A, (db) => db.query(`INSERT INTO delivery_log (tenant_id, kind, recipient, subject, status, created_at) VALUES ($1,'k','r','old','sent', now() - interval '200 days')`, [A]));
    expect((await pool.query(`DELETE FROM delivery_log`)).rowCount).toBe(0);            // no center chosen, no switch
    expect((await withTenant(pool, B, (db) => db.query(`DELETE FROM delivery_log`))).rowCount).toBe(0);   // another center
  });
});
