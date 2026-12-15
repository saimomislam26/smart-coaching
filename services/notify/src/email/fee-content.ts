import { localeOf, type Content, type Links } from './content';

export type FeeNoticeKind = 'invoiced' | 'paid' | 'rejected' | 'reversed' | 'overdue';
export interface FeeNotice { kind: FeeNoticeKind; center_name?: string; locale?: string; student_name: string; invoice_no: string; amount: string; description?: string; due_date?: string; balance?: string; receipt_no?: string; reason?: string; late_fee?: string }

/** The wording of fee messages, in the center's language. */
export function feeContent(n: FeeNotice, role: string, links: Links, who?: { name?: string }): Content {
  const l = localeOf(n.locale); const en = l === 'en';
  const lead = who?.name ? (en ? `Dear ${who.name},` : `প্রিয় ${who.name},`) : (en ? 'Hello,' : 'আসসালামু আলাইকুম,');
  const center = n.center_name ? ` — ${n.center_name}` : '';
  const digits = (s: string) => (en ? s : s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[+d]));
  const money = (v?: string) => `৳${digits(v ?? '0.00')}`;
  const due = n.due_date ? new Date(`${n.due_date}T00:00:00Z`).toLocaleDateString(en ? 'en-GB' : 'bn-BD', { dateStyle: 'medium', timeZone: 'UTC' }) : '';
  const child = n.student_name; const amount = money(n.amount); const inv = n.invoice_no;
  const text: Record<FeeNoticeKind, [string, string]> = {
    invoiced: en ? ['New fee to pay', `a new fee of ${amount} for ${child} is ready: ${n.description ?? ''} (invoice ${inv}). Please pay by ${due}`]
      : ['নতুন ফি এসেছে', `${child}-এর জন্য ${amount} টাকার নতুন ফি তৈরি হয়েছে: ${n.description ?? ''} (ইনভয়েস ${inv})। ${due}-এর মধ্যে পরিশোধ করুন`],
    paid: en ? ['Payment received', `we received ${amount} for ${child} (invoice ${inv}, receipt ${n.receipt_no ?? ''}). Still due on this invoice: ${money(n.balance)}`]
      : ['পেমেন্ট পাওয়া গেছে', `${child}-এর ${amount} পাওয়া গেছে (ইনভয়েস ${inv}, রসিদ ${n.receipt_no ?? ''})। এই ইনভয়েসে বাকি: ${money(n.balance)}`],
    rejected: en ? ['Payment not accepted', `the payment of ${amount} you reported for ${child} (invoice ${inv}) was not accepted: ${n.reason ?? ''}. Please check and report it again or talk to the center`]
      : ['পেমেন্ট গ্রহণ করা হয়নি', `${child}-এর জন্য জানানো ${amount} টাকার পেমেন্ট (ইনভয়েস ${inv}) গ্রহণ করা হয়নি: ${n.reason ?? ''}। মিলিয়ে দেখে আবার জানান বা সেন্টারের সাথে কথা বলুন`],
    reversed: en ? ['A payment was taken back', `the payment of ${amount} for ${child} (invoice ${inv}) was taken back by the center: ${n.reason ?? ''}. The amount is due again`]
      : ['একটি পেমেন্ট বাতিল করা হয়েছে', `${child}-এর ${amount} টাকার পেমেন্ট (ইনভয়েস ${inv}) সেন্টার বাতিল করেছে: ${n.reason ?? ''}। টাকাটি আবার বকেয়া দেখাবে`],
    overdue: en ? ['Fee is overdue', `${amount} for ${child} (invoice ${inv}) was due on ${due} and is not paid yet${Number(n.late_fee) > 0 ? `. It includes a late fee of ${money(n.late_fee)}` : ''}`]
      : ['ফি বকেয়া পড়েছে', `${child}-এর ${amount} (ইনভয়েস ${inv}) ${due}-এর মধ্যে দেওয়ার কথা ছিল, এখনো পাওয়া যায়নি${Number(n.late_fee) > 0 ? `। এর মধ্যে ${money(n.late_fee)} লেট ফি আছে` : ''}`],
  };
  const [headline, body] = text[n.kind];
  return { subject: `${headline} — ${inv}`, headline, message: `${lead} ${body}${center}${en ? '.' : '।'}`,
    action_url: `${links.webApp}/${role === 'student' ? 'student' : 'guardian'}`, action_label: en ? 'See the fees' : 'ফি দেখুন' };
}
