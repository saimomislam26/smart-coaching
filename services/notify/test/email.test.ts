import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import * as http from 'node:http';
import { EmailJsSender } from '../src/email/emailjs';
import { buildHandlers, isReservedAddress, makeDeliver } from '../src/email/handlers';

const LINKS = { webApp: 'https://app.example.test', adminPanel: 'https://admin.example.test' };
let server: http.Server; let api = '';
let received: any[] = []; let respond: { status: number; body: string } = { status: 200, body: 'OK' };
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => {
      received.push({ method: req.method, url: req.url, contentType: req.headers['content-type'], body: JSON.parse(d || '{}') });
      res.statusCode = respond.status; res.end(respond.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${(server.address() as any).port}/api/v1.0/email/send`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { received = []; respond = { status: 200, body: 'OK' }; });

const sender = () => new EmailJsSender({ serviceId: 'service_x', templateId: 'template_y', publicKey: 'PUB', privateKey: 'PRIV', apiUrl: api });
const handlers = (s: EmailJsSender | null = sender()) => buildHandlers(s, LINKS);
const run = async (pattern: string, payload: object, h = handlers()) => {
  const reg = h.find((x) => x.pattern === pattern)!;
  await reg.handler({ event_id: 'e1', type: pattern, version: 1, tenant_id: null, occurred_at: new Date().toISOString(), actor: null, request_id: 'req-1', payload } as any, undefined as any);
};
const otp = (over: object = {}) => ({ user_id: 'u1', purpose: 'invite', channel: 'email', to: 'amina@example.test', code: '123456', expires_in_minutes: 2880, locale: 'en', user_type: 'staff', display_name: 'Amina', tenant_slug: 'demo-center', email: 'amina@example.test', ...over });

describe('leave decisions', () => {
  const notice = (kind: string, over: object = {}) => ({ notice: { kind, center_name: 'Demo', locale: 'en', from_date: '2031-05-01', to_date: '2031-05-03', days: 3, channels: { in_app: false, email: true }, recipients: [{ email: 'karim@example.test', name: 'Mr Karim', role: 'teacher', user_id: null }], ...over } });
  it('emails the teacher that the leave was approved or not', async () => {
    await run('teacher.leave.approved', notice('approved'));
    expect(received[0].body.template_params).toMatchObject({ to_email: 'karim@example.test', headline: 'Your leave was approved' }); expect(received[0].body.template_params.message).toContain('1 May 2031 – 3 May 2031');
    await run('teacher.leave.rejected', notice('rejected', { locale: 'bn' }));
    expect(received[1].body.template_params.headline).toBe('আপনার ছুটি মঞ্জুর হয়নি');
  });
  it('sends nothing when nobody is listed', async () => { await run('teacher.leave.approved', { notice: undefined }); expect(received).toHaveLength(0); });
});

describe('EmailJS request', () => {
  it('posts exactly what the EmailJS REST API expects (ids, public key, private access token, template params)', async () => {
    await run('auth.otp.requested', otp());
    expect(received).toHaveLength(1);
    const r = received[0];
    expect(r.method).toBe('POST'); expect(r.url).toBe('/api/v1.0/email/send'); expect(r.contentType).toBe('application/json');
    expect(r.body).toMatchObject({ service_id: 'service_x', template_id: 'template_y', user_id: 'PUB', accessToken: 'PRIV' });
    expect(r.body.template_params).toMatchObject({ to_email: 'amina@example.test', to_name: 'Amina', code: '123456', app_name: 'Smart Coaching' });
    for (const k of ['subject', 'headline', 'message', 'footer']) expect(typeof r.body.template_params[k]).toBe('string');
  });
  it('fromEnv gives a sender only when all four EmailJS settings exist', () => {
    expect(EmailJsSender.fromEnv({} as any)).toBeNull();
    expect(EmailJsSender.fromEnv({ EMAILJS_SERVICE_ID: 'a', EMAILJS_TEMPLATE_ID: 'b', EMAILJS_PUBLIC_KEY: 'c' } as any)).toBeNull();
    expect(EmailJsSender.fromEnv({ EMAILJS_SERVICE_ID: 'a', EMAILJS_TEMPLATE_ID: 'b', EMAILJS_PUBLIC_KEY: 'c', EMAILJS_PRIVATE_KEY: 'd' } as any)).toBeInstanceOf(EmailJsSender);
  });
});

describe('codes and invitations', () => {
  it('invite to a staff member: code + a link to the ADMIN PANEL invite page, prefilled with who and which center (never the code)', async () => {
    await run('auth.otp.requested', otp());
    const p = received[0].body.template_params;
    expect(p.action_url).toBe('https://admin.example.test/invite?id=amina%40example.test&center=demo-center');
    expect(p.action_url).not.toContain('123456'); expect(p.message).toContain('demo-center'); expect(p.message).toContain('48 hours');
  });
  it('invite to a teacher / guardian / student points to the WEBSITE instead', async () => {
    for (const user_type of ['teacher', 'guardian', 'student']) {
      received = []; await run('auth.otp.requested', otp({ user_type }));
      expect(received[0].body.template_params.action_url).toMatch(/^https:\/\/app\.example\.test\/invite\?/);
    }
  });
  it('password reset: code, 10 minutes, link to the right "forgot" page', async () => {
    await run('auth.otp.requested', otp({ purpose: 'password_reset', expires_in_minutes: 10, user_type: 'teacher' }));
    const p = received[0].body.template_params;
    expect(p.subject).toMatch(/reset code/i); expect(p.message).toContain('10 minutes'); expect(p.action_url).toBe('https://app.example.test/forgot');
  });
  it('Bangla locale gives a Bangla email', async () => {
    await run('auth.otp.requested', otp({ locale: 'bn' }));
    expect(received[0].body.template_params.subject).toMatch(/[ঀ-৿]/); expect(received[0].body.template_params.app_name).toBe('স্মার্ট কোচিং');
  });
  it('an email-only account is emailed; a phone-only account is NOT (SMS is not connected — it only logs); an account with both is emailed', async () => {
    await run('auth.otp.requested', otp({ channel: 'email', to: 'only@example.test', email: null })); expect(received).toHaveLength(1);
    received = []; await run('auth.otp.requested', otp({ channel: 'sms', to: '+8801711111111', email: null })); expect(received).toHaveLength(0);
    await run('auth.otp.requested', otp({ channel: 'sms', to: '+8801711111111', email: 'both@example.test' }));
    expect(received).toHaveLength(1); expect(received[0].body.template_params.to_email).toBe('both@example.test');
  });
  it('without EmailJS settings nothing is sent and nothing fails (local development)', async () => {
    await expect(run('auth.otp.requested', otp(), handlers(null))).resolves.toBeUndefined();
    expect(received).toHaveLength(0);
  });
  it('when EmailJS refuses or is down the handler FAILS, so the event is retried and finally dead-lettered', async () => {
    respond = { status: 403, body: 'API calls are disabled for non-browser applications' };
    await expect(run('auth.otp.requested', otp())).rejects.toThrow(/403/);
    respond = { status: 500, body: 'oops' };
    await expect(run('auth.otp.requested', otp())).rejects.toThrow(/500/);
    const down = new EmailJsSender({ serviceId: 's', templateId: 't', publicKey: 'p', privateKey: 'k', apiUrl: 'http://127.0.0.1:1/x' });
    await expect(run('auth.otp.requested', otp(), handlers(down))).rejects.toThrow(/unreachable/);
  });
  it('the private key never appears in an error message', async () => {
    respond = { status: 401, body: 'bad' };
    await expect(run('auth.otp.requested', otp())).rejects.not.toThrow(/PRIV/);
  });
});

describe('center and plan emails', () => {
  const tenant = (over: object = {}) => ({ tenant_id: 't1', name: 'Bright Future', email: 'owner@example.test', locale: 'en', plan_code: 'trial', plan_expires_at: '2026-12-01T10:30:00Z', ...over });
  it('approval email: tells the owner they can sign in, with the exact plan end', async () => {
    await run('tenant.approved', tenant());
    const p = received[0].body.template_params;
    expect(p.to_email).toBe('owner@example.test'); expect(p.message).toContain('Bright Future'); expect(p.message).toMatch(/Free trial plan runs until 1 Dec 2026/); expect(p.action_url).toBe('https://admin.example.test/login');
  });
  it('plan-ending reminder: days left and the exact end moment in Bangladesh time', async () => {
    await run('tenant.plan_expiring', tenant({ days_left: 2 }));
    const p = received[0].body.template_params;
    expect(p.subject).toBe('Your plan ends in 2 days'); expect(p.message).toContain('1 Dec 2026'); expect(p.message).toMatch(/04:30 pm|4:30 pm|16:30/i);   // 10:30 UTC = 16:30 in Dhaka
    received = []; await run('tenant.plan_expiring', tenant({ days_left: 1 })); expect(received[0].body.template_params.subject).toBe('Your plan ends in 1 day');
  });
  it('grace notice: renew within N days, with the exact day it is suspended', async () => {
    await run('tenant.plan_grace', tenant({ grace_days: 3, suspends_at: '2026-12-04T10:30:00Z' }));
    const p = received[0].body.template_params;
    expect(p.subject).toBe('Your plan has ended — renew within 3 days'); expect(p.message).toContain('4 Dec 2026'); expect(p.action_label).toBe('Renew now');
  });
  it('plan-expired suspension is emailed; a MANUAL suspension is not; reactivation is not', async () => {
    await run('tenant.suspended', tenant({ reason: 'plan_expired' }));
    expect(received).toHaveLength(1); expect(received[0].body.template_params.subject).toMatch(/plan has ended/i);
    received = []; await run('tenant.suspended', tenant({ reason: 'manual' })); expect(received).toHaveLength(0);
  });
  it('a center without an email address is skipped quietly', async () => {
    await run('tenant.approved', tenant({ email: null })); expect(received).toHaveLength(0);
  });
  it('Bangla center emails', async () => {
    await run('tenant.plan_expiring', tenant({ locale: 'bn', days_left: 3 }));
    expect(received[0].body.template_params.message).toMatch(/[ঀ-৿]/);
  });
});

describe('reserved test addresses', () => {
  const real = () => new EmailJsSender({ serviceId: 's', templateId: 't', publicKey: 'p', privateKey: 'k', apiUrl: 'http://127.0.0.1:1/never', timeoutMs: 500 });
  const c = { subject: 'Hi', headline: 'h', message: 'm', code: '123456' };
  it('are recognised', () => {
    for (const a of ['a@example.com', 'a@example.org', 'tutor1@example.test', 'x@y.invalid', 'x@school.localhost', 'a@sub.example.com', 'A@EXAMPLE.COM']) expect(isReservedAddress(a), a).toBe(true);
    for (const a of ['a@gmail.com', 'a@example.com.bd', 'a@mytest.com', 'a@portonics.com', 'a@test.com.bd']) expect(isReservedAddress(a), a).toBe(false);
  });
  it('are never sent through the real EmailJS sender (when SKIP_RESERVED_EMAIL=true), real addresses are tried', async () => {
    process.env.SKIP_RESERVED_EMAIL = 'true';
    const deliver = makeDeliver(real());
    await expect(deliver('nobody@example.com', 'N', 'en', c, null)).resolves.toBeUndefined();      // would throw "unreachable" if it tried
    await expect(deliver('person@gmail.com', 'P', 'en', c, null)).rejects.toThrow(/emailjs unreachable/);
    delete process.env.SKIP_RESERVED_EMAIL;
    await expect(deliver('nobody@example.com', 'N', 'en', c, null)).rejects.toThrow(/emailjs unreachable/);   // off by default
  });
});

describe('plan notices go to the roles the owner chose', () => {
  const tn = (over: object = {}) => ({ tenant_id: 't1', name: 'Sunrise', email: 'center@example.test', locale: 'en', plan_code: 'gold', plan_name: 'Gold', plan_name_bn: 'গোল্ড', plan_expires_at: '2026-12-01T10:30:00Z', days_left: 2, notify_roles: ['owner', 'accounts_manager'], ...over });
  const people = [{ email: 'Owner@Example.test', name: 'Rahim', locale: 'en' }, { email: 'accounts@example.test', name: 'Karima', locale: 'bn' }, { email: 'center@example.test', name: 'Same as center', locale: 'en' }];
  const dir = (impl?: (t: string, r: string[]) => Promise<any[]>) => { const calls: any[] = []; return { calls, find: async (t: string, r: string[]) => { calls.push([t, r]); return impl ? impl(t, r) : people; } }; };
  const withDir = (d: any) => buildHandlers(sender(), LINKS, d);

  it('the center email plus every person holding the chosen roles, once per address, each in their own language', async () => {
    const d = dir();
    await run('tenant.plan_expiring', tn(), withDir(d));
    expect(d.calls).toEqual([['t1', ['owner', 'accounts_manager']]]);
    const sent = received.map((r) => [r.body.template_params.to_email, r.body.template_params.subject]);
    expect(sent.map((x) => x[0]).sort()).toEqual(['Owner@Example.test', 'accounts@example.test', 'center@example.test']);       // the duplicate of the center email is sent once
    expect(sent.find((x) => x[0] === 'accounts@example.test')![1]).toMatch(/প্ল্যান/);                                         // Karima reads Bangla
    expect(sent.find((x) => x[0] === 'center@example.test')![1]).toBe('Your plan ends in 2 days');
    expect(received[0].body.template_params.message).toContain('Gold plan');                                                 // a custom plan name, not a fixed list
  });

  it('plan ended and usage almost full use the same recipients', async () => {
    const d = dir();
    await run('tenant.suspended', tn({ reason: 'plan_expired' }), withDir(d));
    expect(received).toHaveLength(3); expect(received.every((r) => /plan has ended|প্ল্যান শেষ/.test(r.body.template_params.subject))).toBe(true);
    received = [];
    await run('tenant.plan_usage_high', tn({ items: [{ resource: 'students', used: 90, max: 100, level: 'high' }, { resource: 'teachers', used: 5, max: 5, level: 'full' }] }), withDir(d));
    expect(received).toHaveLength(3);
    const en = received.find((r) => r.body.template_params.to_email === 'center@example.test')!.body.template_params;
    expect(en.subject).toBe('Sunrise: a plan limit is reached'); expect(en.message).toContain('active students: 90 / 100'); expect(en.message).toContain('teachers: 5 / 5 (full)'); expect(en.message).toContain('Gold plan');
    const bn = received.find((r) => r.body.template_params.to_email === 'accounts@example.test')!.body.template_params;
    expect(bn.subject).toMatch(/সীমা/); expect(bn.message).toContain('সক্রিয় শিক্ষার্থী');
    received = [];
    await run('tenant.plan_usage_high', tn({ items: [{ resource: 'open_batches', used: 9, max: 10, level: 'high' }] }), withDir(d));
    expect(received[0].body.template_params.subject).toBe('Sunrise: a plan limit is almost reached');
  });

  it('when the lookup fails the center email is still served; with nobody to tell the event fails (so it is retried)', async () => {
    const down = dir(async () => { throw new Error('auth down'); });
    await run('tenant.plan_expiring', tn(), withDir(down));
    expect(received.map((r) => r.body.template_params.to_email)).toEqual(['center@example.test']);
    received = [];
    await expect(run('tenant.plan_expiring', tn({ email: null }), withDir(down))).rejects.toThrow(/lookup failed/);
    await run('tenant.plan_expiring', tn({ email: null }), withDir(dir(async () => [])));                                    // nobody holds those roles: skipped quietly
    expect(received).toHaveLength(0);
  });

  it('no roles chosen or no directory → just the center email; a manual suspension is still not emailed', async () => {
    const d = dir();
    await run('tenant.plan_expiring', tn({ notify_roles: [] }), withDir(d));
    expect(d.calls).toEqual([]); expect(received).toHaveLength(1);
    received = []; await run('tenant.plan_expiring', tn(), buildHandlers(sender(), LINKS, null)); expect(received).toHaveLength(1);
    received = []; await run('tenant.suspended', tn({ reason: 'manual' }), withDir(d)); expect(received).toHaveLength(0);
  });
});

describe('class change emails', () => {
  const cls = { batch_name: 'Class 9 Maths', subject_name: 'Maths', date: '2031-03-04', start_time: '10:00', end_time: '11:00', classroom_name: 'Room 1', mode: 'offline', online_link: null, teacher_name: 'Mr Karim' };
  const who = [{ email: 'kid@example.test', name: 'Rahim', role: 'student' }, { email: 'mum@example.test', name: 'Mrs Begum', role: 'guardian' }, { email: 'sir@example.test', name: 'Mr Karim', role: 'teacher' }];
  const ev = (notice: object | undefined) => ({ notice, session_id: 's1' });
  const n = (over: object = {}, recipients = who) => ({ center_name: 'Sunrise Academy', locale: 'en', class: cls, recipients, ...over });

  it('a cancelled class: students, guardians and the teacher each get one email with the day, time and reason', async () => {
    await run('session.cancelled', ev(n({ reason: 'Teacher ill' })));
    expect(received.map((r) => r.body.template_params.to_email).sort()).toEqual(['kid@example.test', 'mum@example.test', 'sir@example.test']);
    const kid = received.find((r) => r.body.template_params.to_email === 'kid@example.test')!.body.template_params;
    expect(kid.subject).toBe('Class cancelled: Class 9 Maths · Maths, Tue 4 Mar, 10:00–11:00');
    expect(kid.message).toContain('Teacher ill'); expect(kid.message).toContain('Sunrise Academy'); expect(kid.message).toContain('Dear Rahim');
    expect(kid.action_url).toBe('https://app.example.test/student');
    const mum = received.find((r) => r.body.template_params.to_email === 'mum@example.test')!.body.template_params;
    expect(mum.message).toContain('for your child'); expect(mum.action_url).toBe('https://app.example.test/guardian');
    expect(received.find((r) => r.body.template_params.to_email === 'sir@example.test')!.body.template_params.action_url).toBe('https://app.example.test/teacher');
  });

  it('Bangla centers get Bangla emails (digits too)', async () => {
    await run('session.cancelled', ev(n({ locale: 'bn' })));
    const p = received[0].body.template_params;
    expect(p.subject).toContain('ক্লাস বাতিল'); expect(p.subject).toContain('১০:০০–১১:০০'); expect(p.message).toContain('বাতিল হয়েছে');
  });

  it('a moved class says from when to when, the room only if it changed, and the online link for online classes', async () => {
    await run('session.rescheduled', ev(n({ new: { date: '2031-03-06', start_time: '14:00', end_time: '15:00', classroom_name: 'Room 2' }, class: { ...cls, mode: 'online', online_link: 'https://meet.example.test/x' } })));
    const p = received[0].body.template_params;
    expect(p.subject).toBe('Class moved: Class 9 Maths · Maths — now Thu 6 Mar, 14:00–15:00');
    expect(p.message).toContain('Tue 4 Mar, 10:00–11:00'); expect(p.message).toContain('Room: Room 2'); expect(p.message).toContain('https://meet.example.test/x');
    received = []; await run('session.rescheduled', ev(n({ new: { date: '2031-03-06', start_time: '14:00', end_time: '15:00', classroom_name: 'Room 1' } })));
    expect(received[0].body.template_params.message).not.toContain('Room:');
  });

  it('a substitute: families are told the new teacher, the substitute that they take the class, the original teacher that it is covered; withdrawing is announced', async () => {
    const people = [{ email: 'kid@example.test', name: 'Rahim', role: 'student' }, { email: 'cover@example.test', name: 'Ms Cover', role: 'substitute' }, { email: 'sir@example.test', name: 'Mr Karim', role: 'original' }];
    await run('session.substituted', ev(n({ substitute_name: 'Ms Cover', original_teacher_name: 'Mr Karim', reason: 'Sick leave', removed: false }, people)));
    const by = (e: string) => received.find((r) => r.body.template_params.to_email === e)!.body.template_params;
    expect(by('kid@example.test').message).toContain('Ms Cover'); expect(by('kid@example.test').message).toContain('instead of Mr Karim'); expect(by('kid@example.test').message).toContain('same');
    expect(by('cover@example.test').subject).toContain('You take a class'); expect(by('cover@example.test').message).toContain('Sick leave');
    expect(by('sir@example.test').subject).toContain('Your class is covered');
    received = [];
    await run('session.substituted', ev(n({ substitute_name: null, original_teacher_name: 'Mr Karim', removed: true }, people)));
    expect(received.find((r) => r.body.template_params.to_email === 'cover@example.test')!.body.template_params.subject).toContain('no longer take');
    expect(received.find((r) => r.body.template_params.to_email === 'kid@example.test')!.body.template_params.message).toContain('regular teacher');
  });

  it('the announcement email carries the teacher\'s text; without one nothing is sent', async () => {
    await run('session.completed', ev(n({ announcement: 'Test next Sunday, bring your calculator' }, who.slice(0, 2))));
    expect(received).toHaveLength(2); expect(received[0].body.template_params.message).toContain('Test next Sunday, bring your calculator');
    received = []; await run('session.completed', ev(n({ announcement: null })));
    expect(received).toHaveLength(0);
  });

  it('events without a notice (nobody to tell) do nothing; one unreachable address does not stop the others, and only a total failure is retried', async () => {
    await run('session.cancelled', ev(undefined)); await run('session.cancelled', ev(n({}, []))); expect(received).toHaveLength(0);
    const sent: string[] = [];
    const picky = { async send(p: any) { if (p.to_email === 'bad@example.test') throw new Error('mailbox refused'); sent.push(p.to_email); } };
    const h = buildHandlers(picky as any, LINKS);
    await run('session.cancelled', ev(n({}, [{ email: 'bad@example.test', name: 'B', role: 'student' }, ...who])), h);
    expect(sent.sort()).toEqual(['kid@example.test', 'mum@example.test', 'sir@example.test']);
    const dead = { async send() { throw new Error('emailjs down'); } };
    await expect(run('session.cancelled', ev(n()), buildHandlers(dead as any, LINKS))).rejects.toThrow(/emailjs down/);
  });
});

describe('attendance emails', () => {
  const cls = { batch_name: 'Class 9 Maths', subject_name: 'Maths', date: '2031-03-04', start_time: '10:00', end_time: '11:00', classroom_name: 'Room 1', mode: 'offline', online_link: null, teacher_name: 'Mr Karim' };
  const who = [{ email: 'kid@example.test', name: 'Rahim', role: 'student' }, { email: 'mum@example.test', name: 'Mrs Begum', role: 'guardian' }];
  const n = (over: object = {}, recipients = who) => ({ center_name: 'Sunrise Academy', locale: 'en', student_name: 'Rahim', recipients, ...over });
  const to = (e: string) => received.find((r) => r.body.template_params.to_email === e)!.body.template_params;

  it('absence: the student and the guardians are told which class, with the reason', async () => {
    await run('attendance.absent', { notice: n({ class: cls, reason: 'Fever' }) });
    expect(received).toHaveLength(2);
    expect(to('mum@example.test').subject).toBe('Rahim was absent: Class 9 Maths · Maths, Tue 4 Mar, 10:00–11:00');
    expect(to('mum@example.test').message).toContain('Rahim was marked absent'); expect(to('mum@example.test').message).toContain('Fever'); expect(to('mum@example.test').action_url).toBe('https://app.example.test/guardian');
    expect(to('kid@example.test').message).toContain('you were marked absent'); expect(to('kid@example.test').action_url).toBe('https://app.example.test/student');
  });

  it('low attendance and the monthly summary state the numbers; Bangla centers get Bangla', async () => {
    await run('attendance.low_threshold', { notice: n({ attended: 6, classes: 10, percent: 60, threshold: 75, days: 30 }) });
    expect(to('mum@example.test').subject).toBe('Low attendance: Rahim (60%)'); expect(to('mum@example.test').message).toContain('attended 6 of 10 classes'); expect(to('mum@example.test').message).toContain('75%');
    received = [];
    await run('attendance.monthly_summary', { notice: n({ month: '2031-03', attended: 9, classes: 10, percent: 90, excused: 2 }) });
    expect(to('kid@example.test').subject).toContain('March 2031'); expect(to('kid@example.test').message).toContain('2 excused');
    received = [];
    await run('attendance.absent', { notice: n({ locale: 'bn', class: cls }) });
    expect(received[0].body.template_params.subject).toContain('অনুপস্থিত'); expect(received[0].body.template_params.subject).toContain('১০:০০');
  });

  it('nothing to send without a notice or recipients; one bad address does not stop the rest; a total failure is retried', async () => {
    await run('attendance.absent', { notice: undefined }); await run('attendance.absent', { notice: n({ class: cls }, []) });
    expect(received).toHaveLength(0);
    const sent: string[] = [];
    const picky = { async send(p: any) { if (p.to_email === 'kid@example.test') throw new Error('refused'); sent.push(p.to_email); } };
    await run('attendance.absent', { notice: n({ class: cls }) }, buildHandlers(picky as any, LINKS));
    expect(sent).toEqual(['mum@example.test']);
    const dead = { async send() { throw new Error('emailjs down'); } };
    await expect(run('attendance.absent', { notice: n({ class: cls }) }, buildHandlers(dead as any, LINKS))).rejects.toThrow(/emailjs down/);
  });
});
