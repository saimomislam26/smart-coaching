import { Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { HandlerRegistration } from '../lib';
import { announcementContent, announcementVars, attendanceVars, classVars, type BatchAnnouncement, appName, approvedContent, attendanceContent, classChangeContent, type AttendanceKind, type AttendanceNotice, planUsageContent, type ClassChangeKind, type ClassNotice, type NoticeRole, type UsageItem, footer, localeOf, otpContent, planExpiredContent, planExpiringContent, planGraceContent, type Content, type Links, type OtpEvent, type TenantMail } from './content';
import { loadOverrides } from './templates.controller';
import { feeContent, type FeeNotice } from './fee-content';
import { leaveContent, type LeaveNotice } from './leave-content';
import { isKey, withOverride, type Loc } from './templates';
import { addInbox } from '../inbox/inbox';
import { logDelivery } from '../inbox/delivery-log';
import { EmailJsSender, type EmailSender } from './emailjs';
import { log as recLog, recipientsFromEnv, type Recipient, type RecipientDirectory } from './recipients';

const log = new Logger('notify');
const mask = (to: string) => (to.includes('@') ? to.replace(/^(.).*(@.*)$/, '$1***$2') : to.replace(/^(\+88017|\+8801\d).*(\d{2})$/, '$1******$2'));

export const linksFromEnv = (env = process.env): Links => ({
  webApp: (env.WEB_APP_URL ?? 'http://localhost:3200').replace(/\/$/, ''),
  adminPanel: (env.ADMIN_PANEL_URL ?? 'http://localhost:3100').replace(/\/$/, ''),
});

/**
 * Sends one email through EmailJS. If EmailJS is not configured (local development) it only logs — and succeeds, so nothing retries
 * forever. If it IS configured and fails, the error is thrown: the event is retried with backoff and finally dead-lettered (visible in the outbox).
 */
/** Addresses that can never receive mail (RFC 2606 / 6761): example.*, *.test, *.invalid, *.localhost. Used by tests, demos and the e2e scripts. */
export const isReservedAddress = (to: string) => /@([^@]+\.)?(example\.(com|org|net)|[^.@]+\.(test|invalid|localhost)|test|invalid|localhost|example)$/i.test(to.trim());

export interface DeliverMeta { tenantId?: string | null; eventId?: string | null; kind: string }
export function makeDeliver(sender: EmailSender | null) {
  return async function deliver(to: string, name: string, locale: unknown, c: Content, requestId: string | null, meta?: DeliverMeta) {
    const rec = (status: 'sent' | 'failed' | 'skipped', reason?: string) => (meta ? logDelivery({ tenantId: meta.tenantId, eventId: meta.eventId, kind: meta.kind, recipient: mask(to), subject: c.subject, status, reason }) : Promise.resolve());
    // With SKIP_RESERVED_EMAIL=true (dev/demo) and the REAL EmailJS sender, mail to a reserved test address is never sent (it would only bounce and use up the free quota).
    // Development can still read the code from the log when MOCK_SMS_LOG_BODY=true.
    if (sender instanceof EmailJsSender && process.env.SKIP_RESERVED_EMAIL === 'true' && isReservedAddress(to)) {
      log.log(JSON.stringify({ event: 'email.skipped_reserved_address', to: mask(to), subject: c.subject, ...(process.env.MOCK_SMS_LOG_BODY === 'true' && c.code ? { code: c.code } : {}), request_id: requestId }));
      await rec('skipped', 'Test address (example.* / *.test) — never sent');
      return;
    }
    if (!sender) { log.log(JSON.stringify({ event: 'email.skipped_not_configured', to: mask(to), subject: c.subject, request_id: requestId })); await rec('skipped', 'Email sending is not set up'); return; }
    const l = localeOf(locale);
    try { await sender.send({ to_email: to, to_name: name, ...c, footer: footer(l), app_name: appName(l) }); }
    catch (e) { await rec('failed', String((e as Error)?.message ?? e)); throw e; }
    log.log(JSON.stringify({ event: 'email.sent', to: mask(to), subject: c.subject, request_id: requestId }));
    await rec('sent');
  };
}

type PlanEvent = TenantMail & { tenant_id: string; notify_roles?: string[] };

export function buildHandlers(sender: EmailSender | null = EmailJsSender.fromEnv(), links: Links = linksFromEnv(), directory: RecipientDirectory | null = recipientsFromEnv()): HandlerRegistration[] {
  const deliver = makeDeliver(sender);
  /**
   * A class was cancelled / moved / given a substitute teacher / ended with an announcement: email everyone Core listed (students, guardians, teachers),
   * one email per address, each in the center's language. Core already left the event without a `notice` when nobody must be told (email notices switched
   * off, the class had already started, nobody has an email). One failing address does not stop the others or repeat them: the event is retried only when
   * NOBODY could be reached.
   */
  type Recip = { email?: string | null; name: string; role: NoticeRole; user_id?: string | null };
  type NoticeEvt = { event_id?: string; tenant_id?: string | null; request_id: string | null; payload: unknown };
  /**
   * One message per listed person: into their in-app inbox (when they have a login and the center allows in-app) and by email (when they have an address and
   * the center allows email — `channels` comes from Settings → Notifications; missing = both). One failing address does not stop the others; the event is
   * retried only when an email was wanted and NOBODY could be reached.
   */
  async function fanOut(evt: NoticeEvt, n: { locale?: string; recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } }, kind: string, db: PoolClient | undefined, build: (r: Recip) => Content, vars?: (r: Recip) => Record<string, string>) {
    const wantEmail = n.channels?.email !== false; const wantInbox = n.channels?.in_app !== false;
    let sent = 0; let tried = 0; let lastError: unknown = null;
    const own = db && evt.tenant_id && vars && isKey(kind) ? await loadOverrides(db, evt.tenant_id, kind) : {};      // the center's own wording, when it has set one
    const loc: Loc = n.locale === 'en' ? 'en' : 'bn';
    for (const r of n.recipients) {
      const content = vars ? withOverride(build(r), own[loc], vars(r)) : build(r);
      if (wantInbox) await addInbox(db, evt.tenant_id ?? null, evt.event_id ?? '', r.user_id, { kind, title: content.headline || content.subject, body: content.message, link: content.action_url });
      if (!wantEmail || !r.email) continue;
      tried++;
      try { await deliver(r.email, r.name, n.locale, content, evt.request_id, { tenantId: evt.tenant_id, eventId: evt.event_id, kind }); sent++; }
      catch (e) { lastError = e; recLog.warn(`${kind} notice to ${mask(r.email)} failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`); }
    }
    if (tried > 0 && sent === 0 && lastError) throw lastError as Error;
  }

  async function attendanceNotice(evt: NoticeEvt, kind: AttendanceKind, db?: PoolClient) {
    const n = (evt.payload as { notice?: AttendanceNotice & { recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } } }).notice;
    if (!n || !n.recipients?.length) return;
    await fanOut(evt, n, `attendance.${kind}`, db, (r) => attendanceContent(kind, n, r.role, links, { name: r.name }), (r) => attendanceVars(n, { name: r.name }));
  }

  async function classNotice(evt: NoticeEvt, kind: ClassChangeKind, db?: PoolClient) {
    const n = (evt.payload as { notice?: ClassNotice & { recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } } }).notice;
    if (!n || !n.recipients?.length) return;
    if (kind === 'announcement' && !n.announcement) return;
    await fanOut(evt, n, `class.${kind}`, db, (r) => classChangeContent(kind, n, r.role, links, { name: r.name }), (r) => classVars(n, { name: r.name }));
  }

  async function batchAnnouncement(evt: NoticeEvt, db?: PoolClient) {
    const n = (evt.payload as { notice?: BatchAnnouncement & { recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } } }).notice;
    if (!n || !n.recipients?.length) return;
    await fanOut(evt, n, 'announcement.batch', db, (r) => announcementContent(n, r.role, links, { name: r.name }), (r) => announcementVars(n, { name: r.name }));
  }

  /**
   * Plan notices go to the center's own email AND to the people holding the roles the owner chose (default: the owner), each in their own language,
   * once per address. If the people lookup fails but the center has an email, that email is still served; with nobody to tell, the event fails and is retried.
   */
  async function planNotice(evt: { event_id?: string; request_id: string | null }, p: PlanEvent, content: (locale: string | undefined) => Content, db?: PoolClient) {
    const to = new Map<string, Recipient>();
    if (p.email) to.set(p.email.toLowerCase(), { email: p.email, name: p.name, locale: p.locale });
    let lookupFailed: unknown = null;
    if (directory && p.tenant_id && (p.notify_roles ?? []).length) {
      try { for (const r of await directory.find(p.tenant_id, p.notify_roles!)) if (!to.has(r.email.toLowerCase())) to.set(r.email.toLowerCase(), r); }
      catch (e) { lookupFailed = e; recLog.warn(`could not look up plan-alert recipients: ${String(e)}`); }
    }
    if (to.size === 0) { if (lookupFailed) throw new Error('no recipient for the plan notice (lookup failed)'); return; }   // a center with nobody to tell is skipped quietly
    for (const r of to.values()) {
      const c = content(r.locale ?? p.locale);
      await addInbox(db, p.tenant_id ?? null, evt.event_id ?? '', r.user_id, { kind: 'plan.notice', title: c.headline || c.subject, body: c.message, link: c.action_url });
      await deliver(r.email, r.name, r.locale ?? p.locale, c, evt.request_id, { tenantId: p.tenant_id, eventId: evt.event_id, kind: 'plan.notice' });
    }
  }
  const smsMock = (p: OtpEvent & { channel: string; to: string }, requestId: string | null) => {
    // SMS is not connected yet: phone-only accounts get a log line (the code only when MOCK_SMS_LOG_BODY=true, dev)
    const text = p.locale === 'en' ? `Your Smart Coaching code is ${p.code}. Valid for ${p.expires_in_minutes} minutes.` : `আপনার স্মার্ট কোচিং কোড ${p.code}। মেয়াদ ${p.expires_in_minutes} মিনিট।`;
    log.log(JSON.stringify({ event: 'sms.mock.sent', purpose: p.purpose, to: mask(p.to), body: process.env.MOCK_SMS_LOG_BODY === 'true' ? text : '[hidden]', request_id: requestId }));
  };
  return [
    {
      pattern: 'auth.otp.requested',
      handler: async (evt) => {
        const p = evt.payload as OtpEvent & { channel: 'sms' | 'email'; to: string };
        const email = p.email ?? (p.channel === 'email' ? p.to : null);
        if (p.channel === 'sms' && !email) return smsMock(p, evt.request_id);                // phone-only account
        if (p.channel === 'sms') smsMock(p, evt.request_id);                                // has both: also log the SMS stand-in
        await deliver(email!, p.display_name ?? '', p.locale, otpContent(p, links), evt.request_id);
      },
    },
    {
      pattern: 'tenant.approved',
      handler: async (evt) => { const t = evt.payload as TenantMail; if (t.email) await deliver(t.email, t.name, t.locale, approvedContent(t, links), evt.request_id); },
    },
    {
      pattern: 'tenant.plan_grace',
      handler: async (evt, db) => { const t = evt.payload as PlanEvent; await planNotice(evt, t, (loc) => planGraceContent({ ...t, locale: loc ?? t.locale }, links), db); },
    },
    {
      pattern: 'tenant.plan_expiring',
      handler: async (evt, db) => { const t = evt.payload as PlanEvent; await planNotice(evt, t, (loc) => planExpiringContent({ ...t, locale: loc ?? t.locale }, links), db); },
    },
    {
      pattern: 'tenant.suspended',
      handler: async (evt, db) => {
        const t = evt.payload as PlanEvent;
        if (t.reason === 'plan_expired') await planNotice(evt, t, (loc) => planExpiredContent({ ...t, locale: loc ?? t.locale }), db);      // a manual suspension is not emailed
      },
    },
    {
      pattern: 'session.cancelled',
      handler: async (evt, db) => classNotice(evt, 'cancelled', db),
    },
    {
      pattern: 'session.rescheduled',
      handler: async (evt, db) => classNotice(evt, 'rescheduled', db),
    },
    {
      pattern: 'session.substituted',
      handler: async (evt, db) => classNotice(evt, 'substituted', db),
    },
    {
      pattern: 'session.completed',
      handler: async (evt, db) => classNotice(evt, 'announcement', db),          // only when the teacher wrote an announcement for the students
    },
    { pattern: 'announcement.batch', handler: async (evt, db) => batchAnnouncement(evt, db) },
    {
      pattern: 'fees.notice',
      handler: async (evt, db) => {
        const n = (evt.payload as { notice?: FeeNotice & { recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } } }).notice;
        if (n?.recipients?.length) await fanOut(evt, n, `fees.${n.kind}`, db, (r) => feeContent(n, r.role, links, { name: r.name }));
      },
    },
    ...(['approved', 'rejected'] as const).map((k) => ({
      pattern: `teacher.leave.${k}`,
      handler: async (evt: NoticeEvt, db?: PoolClient) => {
        const n = (evt.payload as { notice?: LeaveNotice & { recipients: Recip[]; channels?: { email?: boolean; in_app?: boolean } } }).notice;
        if (n?.recipients?.length) await fanOut(evt, n, `leave.${k}`, db, (r) => leaveContent(n, links, { name: r.name }));
      },
    })),
    { pattern: 'attendance.absent', handler: async (evt, db) => attendanceNotice(evt, 'absent', db) },
    { pattern: 'attendance.low_threshold', handler: async (evt, db) => attendanceNotice(evt, 'low', db) },
    { pattern: 'attendance.monthly_summary', handler: async (evt, db) => attendanceNotice(evt, 'monthly', db) },
    {
      pattern: 'tenant.plan_usage_high',
      handler: async (evt, db) => {
        const t = evt.payload as PlanEvent & { items: UsageItem[]; plan_name?: string };
        await planNotice(evt, t, (loc) => planUsageContent({ name: t.name, plan_name: t.plan_name, items: t.items, locale: t.locale }, links, loc), db);
      },
    },
  ];
}
