import type { Content } from './content';

/**
 * Message templates a center can customize (subject, headline, message — per language). Texts use {placeholders}; the same placeholders are filled with
 * real values when a notice is sent. The built-in wording stays in code (content.ts); `DEFAULTS` below is the starting text the editor offers — it
 * says the same thing as the built-in message, written with placeholders so the owner can change it.
 */
export type TemplateKey = 'class.cancelled' | 'class.rescheduled' | 'attendance.absent' | 'attendance.low' | 'attendance.monthly' | 'announcement.batch';
export type Loc = 'en' | 'bn';
export interface Text { subject: string; headline: string; message: string }

export const VARIABLES: Record<TemplateKey, string[]> = {
  'class.cancelled': ['name', 'class', 'when', 'reason', 'center'],
  'class.rescheduled': ['name', 'class', 'when', 'new_when', 'center'],
  'attendance.absent': ['name', 'student', 'class', 'when', 'reason', 'center'],
  'attendance.low': ['name', 'student', 'percent', 'threshold', 'attended', 'classes', 'days', 'center'],
  'attendance.monthly': ['name', 'student', 'month', 'percent', 'attended', 'classes', 'center'],
  'announcement.batch': ['name', 'title', 'message', 'batch', 'center'],
};
export const KEYS = Object.keys(VARIABLES) as TemplateKey[];
export const isKey = (k: string): k is TemplateKey => (KEYS as string[]).includes(k);

export const SAMPLES: Record<Loc, Record<string, string>> = {
  en: { name: 'Anika Rahman', student: 'Anika', class: 'Class 9 Maths', when: 'Tue 1 Dec, 16:00–17:00', new_when: 'Wed 2 Dec, 17:00–18:00', reason: 'Teacher is unwell', center: 'Bright Future Coaching', percent: '68%', threshold: '75%', attended: '13', classes: '19', days: '30', month: 'November 2026', title: 'Exam on Friday', message: 'Bring your calculator.', batch: 'Evening Batch' },
  bn: { name: 'আনিকা রহমান', student: 'আনিকা', class: 'নবম শ্রেণি গণিত', when: 'মঙ্গল ১ ডিসেম্বর, ১৬:০০–১৭:০০', new_when: 'বুধ ২ ডিসেম্বর, ১৭:০০–১৮:০০', reason: 'শিক্ষক অসুস্থ', center: 'ব্রাইট ফিউচার কোচিং', percent: '৬৮%', threshold: '৭৫%', attended: '১৩', classes: '১৯', days: '৩০', month: 'নভেম্বর ২০২৬', title: 'শুক্রবার পরীক্ষা', message: 'ক্যালকুলেটর আনবেন।', batch: 'সন্ধ্যা ব্যাচ' },
};

export const DEFAULTS: Record<TemplateKey, Record<Loc, Text>> = {
  'class.cancelled': {
    en: { subject: 'Class cancelled: {class}, {when}', headline: 'A class has been cancelled', message: 'Dear {name}, the class {class} on {when} has been cancelled ({reason}) — {center}. You do not need to attend.' },
    bn: { subject: 'ক্লাস বাতিল: {class}, {when}', headline: 'একটি ক্লাস বাতিল হয়েছে', message: 'প্রিয় {name}, {when} তারিখের {class} ক্লাস বাতিল হয়েছে ({reason}) — {center}। আপনাকে আসতে হবে না।' },
  },
  'class.rescheduled': {
    en: { subject: 'Class moved: {class} — now {new_when}', headline: 'A class has been moved', message: 'Dear {name}, the class {class} that was on {when} has been moved to {new_when} — {center}.' },
    bn: { subject: 'ক্লাসের সময় বদলেছে: {class} — এখন {new_when}', headline: 'ক্লাসের সময় বদলেছে', message: 'প্রিয় {name}, {when} তারিখের {class} ক্লাস সরিয়ে {new_when}-এ করা হয়েছে — {center}।' },
  },
  'attendance.absent': {
    en: { subject: '{student} was absent: {class}, {when}', headline: 'Absent from a class', message: 'Dear {name}, {student} was marked absent from {class} on {when} ({reason}) — {center}. If this is a mistake, please tell the center.' },
    bn: { subject: '{student} অনুপস্থিত ছিল: {class}, {when}', headline: 'ক্লাসে অনুপস্থিত', message: 'প্রিয় {name}, {when} তারিখের {class} ক্লাসে {student}-কে অনুপস্থিত দেখানো হয়েছে ({reason}) — {center}। ভুল হলে সেন্টারকে জানান।' },
  },
  'attendance.low': {
    en: { subject: 'Low attendance: {student} ({percent})', headline: 'Attendance is below the expected level', message: 'Dear {name}, in the last {days} days {student} attended {attended} of {classes} classes ({percent}), below the {threshold} the center expects — {center}. Regular attendance matters; please get in touch if something is wrong.' },
    bn: { subject: 'কম উপস্থিতি: {student} ({percent})', headline: 'উপস্থিতি প্রত্যাশার চেয়ে কম', message: 'প্রিয় {name}, গত {days} দিনে {student} {classes}টির মধ্যে {attended}টি ক্লাসে ছিল ({percent}), যা সেন্টারের প্রত্যাশিত {threshold}-এর কম — {center}। নিয়মিত উপস্থিতি জরুরি; কোনো সমস্যা থাকলে জানান।' },
  },
  'attendance.monthly': {
    en: { subject: 'Attendance in {month}: {student} {percent}', headline: 'Attendance summary for {month}', message: 'Dear {name}, in {month} {student} attended {attended} of {classes} classes ({percent}) — {center}.' },
    bn: { subject: '{month} মাসের উপস্থিতি: {student} {percent}', headline: '{month} মাসের উপস্থিতির সারাংশ', message: 'প্রিয় {name}, {month} মাসে {student} {classes}টির মধ্যে {attended}টি ক্লাসে ছিল ({percent}) — {center}।' },
  },
  'announcement.batch': {
    en: { subject: '{title} — {batch}', headline: '{title}', message: 'Dear {name}, {message}\n\nBatch: {batch} — {center}' },
    bn: { subject: '{title} — {batch}', headline: '{title}', message: 'প্রিয় {name}, {message}\n\nব্যাচ: {batch} — {center}' },
  },
};

export const LIMITS = { subject: 150, headline: 120, message: 2000 } as const;
const PLACEHOLDER = /\{([a-z_]+)\}/g;

/** Placeholders used in a text that this template does not offer. */
export function unknownPlaceholders(key: TemplateKey, t: Text): string[] {
  const ok = new Set(VARIABLES[key]); const bad = new Set<string>();
  for (const s of [t.subject, t.headline, t.message]) for (const m of s.matchAll(PLACEHOLDER)) if (!ok.has(m[1])) bad.add(m[1]);
  return [...bad];
}

/** Fills `{name}`-style placeholders; a placeholder with no value becomes empty. Values are inserted as plain text (never interpreted again). */
export const fillTemplate = (s: string, vars: Record<string, string>) => s.replace(PLACEHOLDER, (_, k) => vars[k] ?? '').replace(/[ \t]+\n/g, '\n').trim();

export const renderText = (t: Text, vars: Record<string, string>): Text => ({ subject: fillTemplate(t.subject, vars).replace(/\s+/g, ' '), headline: fillTemplate(t.headline, vars).replace(/\s+/g, ' '), message: fillTemplate(t.message, vars) });

/** Applies a center's own wording to built-in content (button and code stay as built). */
export const withOverride = (base: Content, t: Text | undefined, vars: Record<string, string>): Content => (t ? { ...base, ...renderText(t, vars) } : base);
