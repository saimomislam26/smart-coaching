import type { EmailParams } from './emailjs';

export type Locale = 'bn' | 'en';
export interface Links { webApp: string; adminPanel: string }
export type Content = Pick<EmailParams, 'subject' | 'headline' | 'message' | 'code' | 'code_label' | 'action_url' | 'action_label'>;

const APP = { en: 'Smart Coaching', bn: 'স্মার্ট কোচিং' };
const FOOTER = { en: 'You received this because of an action on Smart Coaching. If this was not you, you can ignore this email.', bn: 'স্মার্ট কোচিংয়ে একটি কাজের কারণে আপনি এই ইমেইল পেয়েছেন। এটি আপনি না হলে উপেক্ষা করতে পারেন।' };
export const appName = (l: Locale) => APP[l];
export const footer = (l: Locale) => FOOTER[l];
export const localeOf = (v: unknown): Locale => (v === 'en' ? 'en' : 'bn');

const when = (iso: string, l: Locale) => new Date(iso).toLocaleString(l === 'en' ? 'en-GB' : 'bn-BD', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' });
const hours = (min: number) => Math.round(min / 60);
/** Bangla emails use Bangla digits. */
const num = (x: number, l: Locale) => (l === 'bn' ? x.toLocaleString('bn-BD', { useGrouping: false }) : String(x));
/** Staff and the platform team use the admin panel; teachers, students and guardians use the website. */
export const baseFor = (userType: string | undefined, l: Links) => (userType === 'staff' || userType === 'platform' ? l.adminPanel : l.webApp);

export interface OtpEvent { purpose: string; code: string; expires_in_minutes: number; locale?: string; user_type?: string; display_name?: string; tenant_slug?: string | null; to: string; email?: string | null }

export function otpContent(p: OtpEvent, links: Links): Content {
  const l = localeOf(p.locale); const base = baseFor(p.user_type, links); const name = p.display_name ?? '';
  if (p.purpose === 'invite') {
    const id = encodeURIComponent(p.email ?? p.to); const center = p.tenant_slug ? `&center=${encodeURIComponent(p.tenant_slug)}` : '';
    const msg = l === 'en'
      ? `Hello ${name}, you have been invited to join a coaching center on Smart Coaching${p.tenant_slug ? ` (center code: ${p.tenant_slug})` : ''}. Use the code below to choose your own password. It is valid for ${hours(p.expires_in_minutes)} hours.`
      : `${name}, আপনাকে স্মার্ট কোচিংয়ে একটি কোচিং সেন্টারে যোগ দিতে আমন্ত্রণ জানানো হয়েছে${p.tenant_slug ? ` (সেন্টার কোড: ${p.tenant_slug})` : ''}। নিচের কোড দিয়ে নিজের পাসওয়ার্ড ঠিক করুন। কোডটি ${num(hours(p.expires_in_minutes), l)} ঘণ্টা বৈধ।`;
    return { subject: l === 'en' ? 'You are invited to Smart Coaching' : 'স্মার্ট কোচিংয়ে আপনার আমন্ত্রণ', headline: l === 'en' ? 'You have been invited' : 'আপনি আমন্ত্রিত', message: msg,
      code: p.code, code_label: l === 'en' ? 'Your invite code' : 'আপনার আমন্ত্রণ কোড', action_url: `${base}/invite?id=${id}${center}`, action_label: l === 'en' ? 'Set my password' : 'পাসওয়ার্ড ঠিক করুন' };
  }
  return {
    subject: l === 'en' ? 'Your Smart Coaching password reset code' : 'আপনার স্মার্ট কোচিং পাসওয়ার্ড রিসেট কোড',
    headline: l === 'en' ? 'Reset your password' : 'পাসওয়ার্ড রিসেট করুন',
    message: l === 'en' ? `Use this code to reset your password. It is valid for ${p.expires_in_minutes} minutes. If you did not ask for it, ignore this email — your password stays the same.`
      : `পাসওয়ার্ড রিসেট করতে এই কোডটি ব্যবহার করুন। কোডটি ${num(p.expires_in_minutes, l)} মিনিট বৈধ। আপনি না চাইলে এটি উপেক্ষা করুন — আপনার পাসওয়ার্ড অপরিবর্তিত থাকবে।`,
    code: p.code, code_label: l === 'en' ? 'Your code' : 'আপনার কোড', action_url: `${base}/forgot`, action_label: l === 'en' ? 'Open the reset page' : 'রিসেট পাতা খুলুন',
  };
}

export interface TenantMail { name: string; email?: string | null; locale?: string; plan_code?: string; plan_name?: string | null; plan_name_bn?: string | null; plan_expires_at?: string | null; days_left?: number; reason?: string; grace_days?: number; suspends_at?: string | null }
const PLAN_NAMES: Record<Locale, Record<string, string>> = { en: { trial: 'Free trial', basic: 'Basic', standard: 'Standard', premium: 'Premium' }, bn: { trial: 'ফ্রি ট্রায়াল', basic: 'বেসিক', standard: 'স্ট্যান্ডার্ড', premium: 'প্রিমিয়াম' } };
const planName = (code: string | undefined, l: Locale) => PLAN_NAMES[l][code ?? ''] ?? (l === 'en' ? 'current' : 'বর্তমান');
/** The plan name the platform team gave it (custom plans too); the old fixed names are only a fallback. */
const planNameOf = (t: { plan_code?: string; plan_name?: string | null; plan_name_bn?: string | null }, l: Locale) => (l === 'bn' ? t.plan_name_bn : null) ?? t.plan_name ?? planName(t.plan_code, l);

export function approvedContent(t: TenantMail, links: Links): Content {
  const l = localeOf(t.locale);
  return { subject: l === 'en' ? 'Your center is approved' : 'আপনার সেন্টার অনুমোদিত হয়েছে', headline: l === 'en' ? 'You can sign in now' : 'এখন সাইন ইন করতে পারবেন',
    message: l === 'en' ? `Good news — ${t.name} has been approved.${t.plan_expires_at ? ` Your ${planNameOf(t, l)} plan runs until ${when(t.plan_expires_at, l)}.` : ''} Sign in to the admin panel to set up your center.`
      : `সুখবর — ${t.name} অনুমোদিত হয়েছে।${t.plan_expires_at ? ` আপনার ${planNameOf(t, l)} প্ল্যান ${when(t.plan_expires_at, l)} পর্যন্ত চলবে।` : ''} সেন্টার সাজাতে অ্যাডমিন প্যানেলে সাইন ইন করুন।`,
    action_url: `${links.adminPanel}/login`, action_label: l === 'en' ? 'Sign in' : 'সাইন ইন' };
}

export function planExpiringContent(t: TenantMail, links: Links): Content {
  const l = localeOf(t.locale); const d = t.days_left ?? 0; const date = t.plan_expires_at ? when(t.plan_expires_at, l) : '';
  return { subject: l === 'en' ? `Your plan ends in ${d} day${d === 1 ? '' : 's'}` : `আপনার প্ল্যান ${num(d, l)} দিনের মধ্যে শেষ হবে`, headline: l === 'en' ? 'Your plan ends soon' : 'আপনার প্ল্যান শিগগিরই শেষ হবে',
    message: l === 'en' ? `The ${planNameOf(t, l)} plan of ${t.name} ends on ${date}. After that the center is limited: only the owner can sign in, to renew. Renew before then to keep everything running.`
      : `${t.name}-এর ${planNameOf(t, l)} প্ল্যান ${date} তারিখে শেষ হবে। এরপর সেন্টার সীমিত হবে: শুধু মালিক সাইন ইন করে নবায়ন করতে পারবেন। সব চালু রাখতে তার আগেই নবায়ন করুন।`,
    action_url: `${links.adminPanel}/login`, action_label: l === 'en' ? 'Open admin panel' : 'অ্যাডমিন প্যানেল খুলুন' };
}

export function planExpiredContent(t: TenantMail): Content {
  const l = localeOf(t.locale);
  return { subject: l === 'en' ? 'Your plan has ended — center suspended' : 'আপনার প্ল্যান শেষ — সেন্টার স্থগিত', headline: l === 'en' ? 'Your plan has ended' : 'আপনার প্ল্যান শেষ হয়েছে',
    message: l === 'en' ? `The plan of ${t.name} ended${t.plan_expires_at ? ` on ${when(t.plan_expires_at, l)}` : ''}, so the center is suspended. The owner can still sign in to renew the plan — everything is kept and comes back as soon as it is renewed. Other users cannot sign in until then.`
      : `${t.name}-এর প্ল্যান${t.plan_expires_at ? ` ${when(t.plan_expires_at, l)} তারিখে` : ''} শেষ হয়েছে, তাই সেন্টার স্থগিত। মালিক সাইন ইন করে প্ল্যান নবায়ন করতে পারবেন — সব তথ্য রাখা আছে, নবায়ন করলেই সব ফিরে আসবে। তার আগে অন্যরা সাইন ইন করতে পারবে না।` };
}

/** Sent ONCE when the plan has ended and the grace period begins (the length is set by the platform owner). */
export function planGraceContent(t: TenantMail, links: Links): Content {
  const l = localeOf(t.locale); const d = t.grace_days ?? 0; const by = t.suspends_at ? when(t.suspends_at, l) : '';
  return { subject: l === 'en' ? `Your plan has ended — renew within ${d} day${d === 1 ? '' : 's'}` : `আপনার প্ল্যান শেষ — ${num(d, l)} দিনের মধ্যে নবায়ন করুন`, headline: l === 'en' ? 'Renew to keep your center running' : 'সেন্টার চালু রাখতে নবায়ন করুন',
    message: l === 'en' ? `The plan of ${t.name} has ended. Everything keeps working until ${by}; after that the center is suspended and only the owner can sign in, to renew. Renew now so nothing is interrupted.`
      : `${t.name}-এর প্ল্যান শেষ হয়েছে। ${by} পর্যন্ত সব চালু থাকবে; এরপর সেন্টার স্থগিত হবে এবং শুধু মালিক সাইন ইন করে নবায়ন করতে পারবেন। কিছু বন্ধ হওয়ার আগেই এখনই নবায়ন করুন।`,
    action_url: `${links.adminPanel}/login`, action_label: l === 'en' ? 'Renew now' : 'এখনই নবায়ন করুন' };
}

export interface UsageItem { resource: string; used: number; max: number; level: 'high' | 'full' }
export interface UsageMail { name: string; locale?: string; plan_name?: string; items: UsageItem[] }
const RESOURCE: Record<Locale, Record<string, string>> = {
  en: { students: 'active students', teachers: 'teachers', open_batches: 'open batches', branches: 'branches' },
  bn: { students: 'সক্রিয় শিক্ষার্থী', teachers: 'শিক্ষক', open_batches: 'খোলা ব্যাচ', branches: 'শাখা' },
};
/** "Almost full / full": which numbers of the plan are nearly used up. Goes to the owner and the roles the owner chose. */
export function planUsageContent(t: UsageMail, links: Links, locale?: string): Content {
  const l = localeOf(locale ?? t.locale);
  const lines = t.items.map((i) => `${RESOURCE[l][i.resource] ?? i.resource}: ${num(i.used, l)} / ${num(i.max, l)}${i.level === 'full' ? (l === 'en' ? ' (full)' : ' (পূর্ণ)') : ''}`).join('; ');
  const full = t.items.some((i) => i.level === 'full');
  return {
    subject: l === 'en' ? (full ? `${t.name}: a plan limit is reached` : `${t.name}: a plan limit is almost reached`) : (full ? `${t.name}: প্ল্যানের সীমা পূর্ণ` : `${t.name}: প্ল্যানের সীমা প্রায় পূর্ণ`),
    headline: l === 'en' ? (full ? 'You have reached a limit of your plan' : 'You are close to a limit of your plan') : (full ? 'আপনার প্ল্যানের একটি সীমা পূর্ণ' : 'আপনার প্ল্যানের একটি সীমা প্রায় পূর্ণ'),
    message: l === 'en' ? `${t.name}${t.plan_name ? ` (${t.plan_name} plan)` : ''}: ${lines}. ${full ? 'New records of this kind are refused until room is freed or the plan is upgraded.' : 'Plan ahead: when it is full, new records of this kind are refused until room is freed or the plan is upgraded.'} Contact the platform team to change the plan.`
      : `${t.name}${t.plan_name ? ` (${t.plan_name} প্ল্যান)` : ''}: ${lines}। ${full ? 'জায়গা খালি না করলে বা প্ল্যান আপগ্রেড না করলে এ ধরনের নতুন তথ্য যোগ করা যাবে না।' : 'আগে থেকে ভাবুন: পূর্ণ হলে জায়গা খালি না করা বা প্ল্যান আপগ্রেড না করা পর্যন্ত এ ধরনের নতুন তথ্য যোগ করা যাবে না।'} প্ল্যান বদলাতে প্ল্যাটফর্ম টিমের সাথে যোগাযোগ করুন।`,
    action_url: `${links.adminPanel}/login`, action_label: l === 'en' ? 'Open admin panel' : 'অ্যাডমিন প্যানেল খুলুন',
  };
}

// ---------------- class changes (cancelled / moved / substitute teacher / announcement) ----------------
export type ClassChangeKind = 'cancelled' | 'rescheduled' | 'substituted' | 'announcement';
export interface ClassInfo { batch_name: string; subject_name?: string | null; date: string; start_time: string; end_time: string; classroom_name?: string | null; mode?: string; online_link?: string | null; teacher_name?: string | null }
export interface ClassNotice {
  center_name?: string; locale?: string; class: ClassInfo;
  reason?: string | null; new?: { date: string; start_time: string; end_time: string; classroom_name?: string | null; teacher_name?: string | null };
  substitute_name?: string | null; original_teacher_name?: string | null; removed?: boolean; announcement?: string | null; topic_covered?: string | null;
}
export type NoticeRole = 'student' | 'guardian' | 'teacher' | 'substitute' | 'original';
const DAYS: Record<Locale, string[]> = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], bn: ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'] };
/** `Tue 4 Mar, 16:00–17:00` in the reader's language (the date is already the center's local date). */
const slot = (d: string, a: string, b: string, l: Locale) => {
  const day = new Date(`${d}T00:00:00Z`);
  const date = day.toLocaleDateString(l === 'en' ? 'en-GB' : 'bn-BD', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${DAYS[l][day.getUTCDay()]} ${date}, ${l === 'bn' ? `${a}–${b}`.replace(/\d/g, (x) => '০১২৩৪৫৬৭৮৯'[+x]) : `${a}–${b}`}`;
};
const what = (c: ClassInfo, l: Locale) => `${c.batch_name}${c.subject_name ? ` · ${c.subject_name}` : ''}`;
const portalOf = (role: NoticeRole, links: Links) => ({ student: `${links.webApp}/student`, guardian: `${links.webApp}/guardian` } as Record<string, string>)[role] ?? `${links.webApp}/teacher`;

export function classChangeContent(kind: ClassChangeKind, n: ClassNotice, role: NoticeRole, links: Links, who?: { name?: string }): Content {
  const l = localeOf(n.locale); const c = n.class; const en = l === 'en';
  const old = slot(c.date, c.start_time, c.end_time, l); const lead = who?.name ? (en ? `Dear ${who.name},` : `প্রিয় ${who.name},`) : (en ? 'Hello,' : 'আসসালামু আলাইকুম,');
  const center = n.center_name ? (en ? ` — ${n.center_name}` : ` — ${n.center_name}`) : '';
  const action_url = portalOf(role, links); const action_label = en ? 'Open my page' : 'আমার পাতা খুলুন';
  const link = c.online_link && c.mode !== 'offline' ? (en ? ` Online class link: ${c.online_link}` : ` অনলাইন ক্লাসের লিংক: ${c.online_link}`) : '';
  const forWhom = role === 'guardian' ? (en ? ' for your child' : ' আপনার সন্তানের জন্য') : '';
  if (kind === 'cancelled') {
    return { subject: en ? `Class cancelled: ${what(c, l)}, ${old}` : `ক্লাস বাতিল: ${what(c, l)}, ${old}`, headline: en ? 'A class has been cancelled' : 'একটি ক্লাস বাতিল হয়েছে',
      message: en ? `${lead} the class ${what(c, l)} on ${old}${forWhom} has been cancelled${n.reason ? ` (${n.reason})` : ''}${center}. You do not need to attend.` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস${forWhom} বাতিল হয়েছে${n.reason ? ` (${n.reason})` : ''}${center}। উপস্থিত হওয়ার প্রয়োজন নেই।`, action_url, action_label };
  }
  if (kind === 'rescheduled' && n.new) {
    const to = slot(n.new.date, n.new.start_time, n.new.end_time, l); const room = n.new.classroom_name && n.new.classroom_name !== c.classroom_name ? (en ? ` Room: ${n.new.classroom_name}.` : ` রুম: ${n.new.classroom_name}।`) : '';
    return { subject: en ? `Class moved: ${what(c, l)} — now ${to}` : `ক্লাসের সময় বদলেছে: ${what(c, l)} — এখন ${to}`, headline: en ? 'A class has been moved' : 'ক্লাসের সময় বদলেছে',
      message: en ? `${lead} the class ${what(c, l)}${forWhom} that was on ${old} has been moved to ${to}.${room}${center}${link}` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস${forWhom} সরিয়ে ${to}-এ করা হয়েছে।${room}${center}${link}`, action_url, action_label };
  }
  if (kind === 'substituted') {
    if (role === 'substitute') {
      return n.removed
        ? { subject: en ? `You no longer take: ${what(c, l)}, ${old}` : `আপনাকে আর ক্লাস নিতে হবে না: ${what(c, l)}, ${old}`, headline: en ? 'Substitute duty withdrawn' : 'বদলি দায়িত্ব সরানো হয়েছে',
            message: en ? `${lead} you no longer take ${what(c, l)} on ${old}; the regular teacher is back${center}.` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস আপনাকে আর নিতে হবে না; নিয়মিত শিক্ষক ফিরেছেন${center}।`, action_url, action_label }
        : { subject: en ? `You take a class: ${what(c, l)}, ${old}` : `আপনি ক্লাস নিচ্ছেন: ${what(c, l)}, ${old}`, headline: en ? 'You are the substitute teacher' : 'আপনি বদলি শিক্ষক',
            message: en ? `${lead} you will take ${what(c, l)} on ${old}${c.classroom_name ? ` in ${c.classroom_name}` : ''}${n.original_teacher_name ? ` instead of ${n.original_teacher_name}` : ''}${n.reason ? ` (${n.reason})` : ''}${center}.${link}` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস${c.classroom_name ? ` ${c.classroom_name}-এ` : ''} আপনি নেবেন${n.original_teacher_name ? `, ${n.original_teacher_name}-এর পরিবর্তে` : ''}${n.reason ? ` (${n.reason})` : ''}${center}।${link}`, action_url, action_label };
    }
    if (role === 'original') {
      return { subject: en ? `Your class is covered: ${what(c, l)}, ${old}` : `আপনার ক্লাসে বদলি: ${what(c, l)}, ${old}`, headline: en ? 'A substitute takes your class' : 'আপনার ক্লাসে বদলি শিক্ষক',
        message: en ? `${lead} ${n.substitute_name ?? 'a substitute'} will take ${what(c, l)} on ${old}${center}.` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস ${n.substitute_name ?? 'বদলি শিক্ষক'} নেবেন${center}।`, action_url, action_label };
    }
    return { subject: en ? `Teacher change: ${what(c, l)}, ${old}` : `শিক্ষক বদল: ${what(c, l)}, ${old}`, headline: en ? 'The teacher of a class has changed' : 'ক্লাসের শিক্ষক বদলেছেন',
      message: n.removed
        ? (en ? `${lead} the class ${what(c, l)} on ${old}${forWhom} will be taken by its regular teacher${n.original_teacher_name ? `, ${n.original_teacher_name}` : ''} again${center}.` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস${forWhom} আবার নিয়মিত শিক্ষক${n.original_teacher_name ? ` ${n.original_teacher_name}` : ''} নেবেন${center}।`)
        : (en ? `${lead} the class ${what(c, l)} on ${old}${forWhom} will be taken by ${n.substitute_name ?? 'a substitute teacher'}${n.original_teacher_name ? ` instead of ${n.original_teacher_name}` : ''}. The time and room stay the same${center}.${link}` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাস${forWhom} ${n.substitute_name ?? 'বদলি শিক্ষক'} নেবেন${n.original_teacher_name ? `, ${n.original_teacher_name}-এর পরিবর্তে` : ''}। সময় ও রুম একই থাকবে${center}।${link}`), action_url, action_label };
  }
  // announcement after a class
  return { subject: en ? `Announcement from ${what(c, l)}` : `${what(c, l)} ক্লাস থেকে ঘোষণা`, headline: en ? 'A note from your class' : 'আপনার ক্লাস থেকে একটি ঘোষণা',
    message: en ? `${lead} after the class ${what(c, l)} on ${old}${forWhom}: ${n.announcement}${center}` : `${lead} ${old} তারিখের ${what(c, l)} ক্লাসের পর${forWhom}: ${n.announcement}${center}`, action_url, action_label };
}

// ---------------- attendance (absence, low attendance, monthly summary) ----------------
export type AttendanceKind = 'absent' | 'low' | 'monthly';
export interface AttendanceNotice {
  center_name?: string; locale?: string; student_name: string; class?: ClassInfo; reason?: string | null;
  attended?: number; absent?: number; excused?: number; classes?: number; percent?: number | null; threshold?: number; days?: number; month?: string;
}
const monthName = (m: string, l: Locale) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString(l === 'en' ? 'en-GB' : 'bn-BD', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const pc = (x: number | null | undefined, l: Locale) => (x === null || x === undefined ? '—' : `${l === 'bn' ? String(x).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]) : x}%`);
export function attendanceContent(kind: AttendanceKind, n: AttendanceNotice, role: NoticeRole, links: Links, who?: { name?: string }): Content {
  const l = localeOf(n.locale); const en = l === 'en';
  const lead = who?.name ? (en ? `Dear ${who.name},` : `প্রিয় ${who.name},`) : (en ? 'Hello,' : 'আসসালামু আলাইকুম,');
  const center = n.center_name ? ` — ${n.center_name}` : '';
  const self = role === 'student'; const child = n.student_name;
  const action_url = self ? `${links.webApp}/student` : `${links.webApp}/guardian`; const action_label = en ? 'See the attendance' : 'উপস্থিতি দেখুন';
  const subj = self ? (en ? 'you' : 'আপনি') : child;
  if (kind === 'absent' && n.class) {
    const when = slot(n.class.date, n.class.start_time, n.class.end_time, l);
    return { subject: en ? `${child} was absent: ${what(n.class, l)}, ${when}` : `${child} অনুপস্থিত ছিল: ${what(n.class, l)}, ${when}`, headline: en ? 'Absent from a class' : 'ক্লাসে অনুপস্থিত',
      message: en ? `${lead} ${self ? 'you were' : `${child} was`} marked absent from ${what(n.class, l)} on ${when}${n.reason ? ` (${n.reason})` : ''}${center}. If this is a mistake, please tell the center.` : `${lead} ${when} তারিখের ${what(n.class, l)} ক্লাসে ${self ? 'আপনাকে' : `${child}-কে`} অনুপস্থিত চিহ্নিত করা হয়েছে${n.reason ? ` (${n.reason})` : ''}${center}। ভুল হলে অনুগ্রহ করে সেন্টারকে জানান।`, action_url, action_label };
  }
  if (kind === 'low') {
    return { subject: en ? `Low attendance: ${child} (${pc(n.percent, l)})` : `কম উপস্থিতি: ${child} (${pc(n.percent, l)})`, headline: en ? 'Attendance is below the expected level' : 'উপস্থিতি প্রত্যাশিত মানের নিচে',
      message: en ? `${lead} in the last ${n.days ?? 30} days ${subj} attended ${n.attended} of ${n.classes} classes (${pc(n.percent, l)}), below the ${pc(n.threshold, l)} the center expects${center}. Regular attendance matters — please get in touch if something is wrong.` : `${lead} গত ${n.days ?? 30} দিনে ${subj} ${n.classes}টির মধ্যে ${n.attended}টি ক্লাসে উপস্থিত ছিল (${pc(n.percent, l)}), যা সেন্টারের প্রত্যাশিত ${pc(n.threshold, l)}-এর নিচে${center}। নিয়মিত উপস্থিতি জরুরি — কোনো সমস্যা থাকলে যোগাযোগ করুন।`, action_url, action_label };
  }
  const mo = monthName(n.month ?? '1970-01', l);
  return { subject: en ? `Attendance in ${mo}: ${child} ${pc(n.percent, l)}` : `${mo} মাসের উপস্থিতি: ${child} ${pc(n.percent, l)}`, headline: en ? `Attendance summary for ${mo}` : `${mo} মাসের উপস্থিতির সারাংশ`,
    message: en ? `${lead} in ${mo} ${subj} attended ${n.attended} of ${n.classes} classes (${pc(n.percent, l)})${n.excused ? `, with ${n.excused} excused` : ''}${center}.` : `${lead} ${mo} মাসে ${subj} ${n.classes}টির মধ্যে ${n.attended}টি ক্লাসে উপস্থিত ছিল (${pc(n.percent, l)})${n.excused ? `, ${n.excused}টি ছুটি অনুমোদিত` : ''}${center}।`, action_url, action_label };
}


// ---------------- announcement to a whole batch ----------------
export interface BatchAnnouncement { center_name?: string; locale?: string; batch_name: string; title: string; message: string }
export function announcementContent(n: BatchAnnouncement, role: NoticeRole, links: Links, who?: { name?: string }): Content {
  const l = localeOf(n.locale); const en = l === 'en';
  const lead = who?.name ? (en ? `Dear ${who.name},` : `প্রিয় ${who.name},`) : (en ? 'Hello,' : 'আসসালামু আলাইকুম,');
  const center = n.center_name ? ` — ${n.center_name}` : '';
  return { subject: `${n.title} — ${n.batch_name}`, headline: n.title, message: `${lead} ${n.message}\n\n${en ? 'Batch' : 'ব্যাচ'}: ${n.batch_name}${center}`, action_url: portalOf(role, links), action_label: en ? 'Open my page' : 'আমার পাতা খুলুন' };
}

// ---------------- placeholder values for the editable templates (see templates.ts) ----------------
type Vars = Record<string, string>;
export function classVars(n: ClassNotice, who?: { name?: string }): Vars {
  const l = localeOf(n.locale); const c = n.class;
  return { name: who?.name ?? '', class: what(c, l), when: slot(c.date, c.start_time, c.end_time, l), new_when: n.new ? slot(n.new.date, n.new.start_time, n.new.end_time, l) : '', reason: n.reason ?? '', center: n.center_name ?? '' };
}
export function attendanceVars(n: AttendanceNotice, who?: { name?: string }): Vars {
  const l = localeOf(n.locale); const c = n.class; const num = (x: number | undefined) => (x === undefined ? '' : l === 'bn' ? String(x).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]) : String(x));
  return { name: who?.name ?? '', student: n.student_name, class: c ? what(c, l) : '', when: c ? slot(c.date, c.start_time, c.end_time, l) : '', reason: n.reason ?? '', center: n.center_name ?? '',
    percent: pc(n.percent, l), threshold: pc(n.threshold, l), attended: num(n.attended), classes: num(n.classes), days: num(n.days ?? 30), month: n.month ? monthName(n.month, l) : '' };
}
export function announcementVars(n: BatchAnnouncement, who?: { name?: string }): Vars {
  return { name: who?.name ?? '', title: n.title, message: n.message, batch: n.batch_name, center: n.center_name ?? '' };
}
