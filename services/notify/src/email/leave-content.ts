import { localeOf, type Content, type Links } from './content';

export interface LeaveNotice { kind: 'approved' | 'rejected'; center_name?: string; locale?: string; from_date: string; to_date: string; days?: number }

/** The teacher is told their leave request was decided, in the center's language. */
export function leaveContent(n: LeaveNotice, links: Links, who?: { name?: string }): Content {
  const en = localeOf(n.locale) === 'en';
  const lead = who?.name ? (en ? `Dear ${who.name},` : `প্রিয় ${who.name},`) : (en ? 'Hello,' : 'আসসালামু আলাইকুম,');
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(en ? 'en-GB' : 'bn-BD', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const span = n.from_date === n.to_date ? day(n.from_date) : `${day(n.from_date)} – ${day(n.to_date)}`;
  const ok = n.kind === 'approved'; const center = n.center_name ? ` — ${n.center_name}` : '';
  const headline = ok ? (en ? 'Your leave was approved' : 'আপনার ছুটি মঞ্জুর হয়েছে') : (en ? 'Your leave was not approved' : 'আপনার ছুটি মঞ্জুর হয়নি');
  const body = ok ? (en ? `your leave request for ${span} has been approved` : `${span}-এর ছুটির আবেদন মঞ্জুর করা হয়েছে`)
    : (en ? `your leave request for ${span} was not approved. Please talk to the center if you need to know why` : `${span}-এর ছুটির আবেদন মঞ্জুর করা হয়নি। কারণ জানতে সেন্টারের সাথে কথা বলুন`);
  return { subject: headline, headline, message: `${lead} ${body}${center}${en ? '.' : '।'}`, action_url: `${links.webApp}/teacher/leave`, action_label: en ? 'See my leave' : 'আমার ছুটি দেখুন' };
}
