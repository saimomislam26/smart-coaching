/** Words for the landing page sections added after the first version (stats, role showcase, more features, pricing, FAQ). English and Bangla. */
type Item = [icon: string, title: string, desc: string];
export interface Landing {
  stats: [string, string][];
  preview: { label: string; sample: string; tiles: [string, string][]; weekly: string; today: string; classes: [string, string, string][]; paid: string; due: string };
  roles: { title: string; sub: string; tabs: { key: string; name: string; headline: string; points: string[]; cta: string; href: string }[] };
  more: { title: string; sub: string; items: Item[] };
  pricing: { title: string; sub: string; free: string; per: string; days: string; students: string; teachers: string; batches: string; branches: string; unlimited: string; cta: string; ctaFree: string; popular: string; loading: string; failed: string; features: Record<string, string>; note: string };
  faq: { title: string; items: [string, string][] };
  cta: { points: string[]; pricing: string; staff: string; portal: string };
  staffLogin: { link: string; hint: string };
}

export const LANDING: Record<'en' | 'bn', Landing> = {
  en: {
    stats: [['Bangla + English', 'every screen, every message'], ['4 role portals', 'owner, teacher, student, guardian'], ['14-day free trial', 'no card required'], ['Works on phones', 'no app store, any browser']],
    preview: { label: 'Today at Bright Future Coaching', sample: 'Sample data', tiles: [['Students', '248'], ['Present today', '92%'], ['Fees this month', '৳ 1.2L'], ['Classes today', '14']], weekly: 'Attendance this week', today: 'Today’s classes', classes: [['4:00 pm', 'Class 9 · Physics', 'Room 2'], ['5:30 pm', 'Class 10 · Math', 'Room 1'], ['7:00 pm', 'HSC · Chemistry', 'Online']], paid: 'Paid', due: 'Due' },
    roles: {
      title: 'A clear view for everyone in the center', sub: 'Each person signs in and sees only what they need.',
      tabs: [
        { key: 'owner', name: 'Owner & staff', headline: 'Run the whole center from one place', points: ['Create classes, batches, rooms and weekly schedules — clashes are caught for you', 'Admit students, link guardians, approve enrollments and keep a waiting list', 'Fee plans, invoices, receipts, discounts and late fees', 'Choose exactly what each staff role can do; every change is in the audit log'], cta: 'Create your center', href: '/register' },
        { key: 'teacher', name: 'Teachers', headline: 'Take attendance in seconds', points: ['Your batches and today’s classes on the first screen', 'Mark attendance on your phone in a few taps', 'Apply for leave and see its history; get notified when it is decided', 'See your monthly hours without asking the office'], cta: 'Teacher sign in', href: '/login' },
        { key: 'student', name: 'Students', headline: 'Never miss a class or a due date', points: ['Today’s and upcoming classes with room and teacher', 'Attendance record and class notices', 'Dues, receipts and payment history in one place', 'Bangla or English, light or dark'], cta: 'Student sign in', href: '/login' },
        { key: 'guardian', name: 'Guardians', headline: 'Know how your child is doing', points: ['Attendance and schedule for every linked child', 'Get told the same day if a child is absent or a class is cancelled', 'See all your children’s fees together', 'One login even if your children study at different centers'], cta: 'Guardian sign in', href: '/login' },
      ],
    },
    more: {
      title: 'And the details that save hours', sub: 'Built from how coaching centers actually work.',
      items: [
        ['qr', 'QR attendance cards', 'Print student cards and mark attendance by scanning.'],
        ['wallet', 'Fees & receipts', 'Fee plans, invoices, receipts, discounts and late fees. Online payment through SSLCommerz is coming next.'],
        ['bell', 'Notices that arrive', 'Absences, class changes and fee reminders by email, with a bell inside the app.'],
        ['branch', 'Multi-branch', 'Several branches, one login, one clean report.'],
        ['shield', 'Roles & audit log', 'Give each person the right access and see who changed what.'],
        ['download', 'Import & export', 'Bring students in from a spreadsheet; take reports out as Excel, PDF or CSV.'],
        ['calendar', 'Smart schedule', 'Weekly routines, substitutes, cancellations and holidays handled.'],
        ['chart', 'Reports', 'Attendance, revenue, who owes what and cash in a few clicks.'],
        ['lock', 'Private by design', 'Each center’s data is isolated, and guardians only see their own children.'],
      ],
    },
    pricing: { title: 'Simple plans, start free', sub: 'Begin with a free trial. Move up when your center grows.', free: 'Free', per: '/ {d} days', days: 'days', students: 'active students', teachers: 'teachers', batches: 'open batches', branches: 'branches', unlimited: 'Unlimited', cta: 'Choose plan', ctaFree: 'Start free trial', popular: 'Popular', loading: 'Loading plans…', failed: 'Plans could not be loaded right now.', features: { portal_logins: 'Parent, student & teacher logins', waiting_list: 'Waiting lists', bulk_actions: 'Bulk actions', export_csv: 'CSV export', priority_support: 'Priority support' }, note: 'Paid plans are paid online on SSLCommerz. Your data stays safe if a plan ends — renew any time to continue.' },
    cta: { points: ['14-day free trial', 'No card required', 'Bangla & English'], pricing: 'See pricing', staff: 'Center owner or staff? Sign in to the admin panel', portal: 'Student, teacher or guardian? Sign in' },
    staffLogin: { link: 'Center login', hint: 'Center owner or staff? Sign in to the admin panel' },
    faq: {
      title: 'Questions, answered',
      items: [
        ['Is there really a free trial?', 'Yes. The free trial lasts 14 days with smaller limits, and needs no card. You can move to a paid plan any time.'],
        ['Do my teachers and parents need to install anything?', 'No. Everything works in the browser on any phone or computer. Center owners and staff can also add the admin panel to their phone’s home screen like an app, and take attendance even without internet — it syncs when the connection is back.'],
        ['Can parents pay fees online?', 'Centers record payments and parents get a receipt for each one. Online payment through SSLCommerz (card, mobile banking, net banking) is being rolled out next.'],
        ['What happens when my plan ends?', 'You get a reminder before the end and a grace period after it. If it lapses, only the owner can sign in to renew; nothing is deleted and everything returns when you renew.'],
        ['Is our data safe and private?', 'Every center’s data is kept separate from all others, guardians see only their own children, and important changes are written to an audit log.'],
        ['Does it work in Bangla?', 'Yes — screens and messages are available in Bangla and English, and each person can choose their own language.'],
      ],
    },
  },
  bn: {
    stats: [['বাংলা + ইংরেজি', 'প্রতিটি স্ক্রিন ও বার্তা'], ['৪টি রোল পোর্টাল', 'মালিক, শিক্ষক, শিক্ষার্থী, অভিভাবক'], ['১৪ দিনের ফ্রি ট্রায়াল', 'কার্ড লাগবে না'], ['ফোনে চলে', 'অ্যাপ স্টোর লাগে না, যেকোনো ব্রাউজারে']],
    preview: { label: 'আজ ব্রাইট ফিউচার কোচিংয়ে', sample: 'নমুনা তথ্য', tiles: [['শিক্ষার্থী', '২৪৮'], ['আজ উপস্থিত', '৯২%'], ['এ মাসের ফি', '৳ ১.২ লক্ষ'], ['আজকের ক্লাস', '১৪']], weekly: 'এই সপ্তাহের উপস্থিতি', today: 'আজকের ক্লাস', classes: [['বিকাল ৪:০০', 'নবম · পদার্থবিজ্ঞান', 'রুম ২'], ['বিকাল ৫:৩০', 'দশম · গণিত', 'রুম ১'], ['রাত ৭:০০', 'এইচএসসি · রসায়ন', 'অনলাইন']], paid: 'পরিশোধিত', due: 'বকেয়া' },
    roles: {
      title: 'সেন্টারের প্রত্যেকের জন্য পরিষ্কার দৃশ্য', sub: 'প্রত্যেকে সাইন ইন করে শুধু নিজের দরকারি অংশটুকুই দেখেন।',
      tabs: [
        { key: 'owner', name: 'মালিক ও স্টাফ', headline: 'পুরো সেন্টার চালান এক জায়গা থেকে', points: ['ক্লাস, ব্যাচ, রুম ও সাপ্তাহিক রুটিন তৈরি করুন — সংঘাত নিজেই ধরা পড়ে', 'শিক্ষার্থী ভর্তি, অভিভাবক যুক্ত করা, ভর্তি অনুমোদন ও অপেক্ষমাণ তালিকা', 'ফি প্ল্যান, ইনভয়েস, রসিদ, ছাড় ও বিলম্ব ফি', 'প্রতিটি স্টাফ রোল কী করতে পারবে তা ঠিক করুন; প্রতিটি পরিবর্তন অডিট লগে থাকে'], cta: 'আপনার সেন্টার তৈরি করুন', href: '/register' },
        { key: 'teacher', name: 'শিক্ষক', headline: 'কয়েক সেকেন্ডে হাজিরা নিন', points: ['প্রথম স্ক্রিনেই আপনার ব্যাচ ও আজকের ক্লাস', 'ফোনে কয়েকটি ট্যাপেই হাজিরা নিন', 'ছুটির আবেদন করুন, ইতিহাস দেখুন; সিদ্ধান্ত হলে নোটিফিকেশন পান', 'অফিসকে জিজ্ঞেস না করেই মাসিক ঘণ্টা দেখুন'], cta: 'শিক্ষক সাইন ইন', href: '/login' },
        { key: 'student', name: 'শিক্ষার্থী', headline: 'কোনো ক্লাস বা বকেয়ার তারিখ মিস করবেন না', points: ['রুম ও শিক্ষকসহ আজকের ও আসন্ন ক্লাস', 'উপস্থিতির রেকর্ড ও ক্লাসের নোটিশ', 'বকেয়া, রসিদ ও পেমেন্টের ইতিহাস এক জায়গায়', 'বাংলা বা ইংরেজি, লাইট বা ডার্ক'], cta: 'শিক্ষার্থী সাইন ইন', href: '/login' },
        { key: 'guardian', name: 'অভিভাবক', headline: 'আপনার সন্তান কেমন করছে জানুন', points: ['প্রতিটি সন্তানের উপস্থিতি ও রুটিন', 'সন্তান অনুপস্থিত থাকলে বা ক্লাস বাতিল হলে একই দিনে জানতে পারবেন', 'সব সন্তানের ফি একসাথে দেখুন', 'সন্তানেরা আলাদা সেন্টারে পড়লেও একটিই লগইন'], cta: 'অভিভাবক সাইন ইন', href: '/login' },
      ],
    },
    more: {
      title: 'আর সেই খুঁটিনাটি যা ঘণ্টার পর ঘণ্টা বাঁচায়', sub: 'কোচিং সেন্টার আসলে যেভাবে চলে, সেভাবেই তৈরি।',
      items: [
        ['qr', 'কিউআর উপস্থিতি কার্ড', 'শিক্ষার্থীর কার্ড ছাপুন, স্ক্যান করে হাজিরা নিন।'],
        ['wallet', 'ফি ও রসিদ', 'ফি প্ল্যান, ইনভয়েস, রসিদ, ছাড় ও বিলম্ব ফি। SSLCommerz-এ অনলাইন পেমেন্ট আসছে।'],
        ['bell', 'যে নোটিশ পৌঁছায়', 'অনুপস্থিতি, ক্লাস বদল ও ফি রিমাইন্ডার ইমেইলে, সাথে অ্যাপের ভেতরে বেল।'],
        ['branch', 'একাধিক শাখা', 'অনেক শাখা, একটি লগইন, একটি পরিচ্ছন্ন রিপোর্ট।'],
        ['shield', 'রোল ও অডিট লগ', 'প্রত্যেককে সঠিক অ্যাক্সেস দিন এবং কে কী বদলেছে দেখুন।'],
        ['download', 'ইমপোর্ট ও এক্সপোর্ট', 'স্প্রেডশিট থেকে শিক্ষার্থী আনুন; রিপোর্ট নিন Excel, PDF বা CSV-তে।'],
        ['calendar', 'স্মার্ট রুটিন', 'সাপ্তাহিক রুটিন, বদলি, বাতিল ও ছুটি সামলানো হয়।'],
        ['chart', 'রিপোর্ট', 'উপস্থিতি, আয়, কার কত বকেয়া ও নগদ — কয়েক ক্লিকে।'],
        ['lock', 'গোপনীয়তা নিশ্চিত', 'প্রতিটি সেন্টারের তথ্য আলাদা, আর অভিভাবক শুধু নিজের সন্তানকেই দেখেন।'],
      ],
    },
    pricing: { title: 'সহজ প্ল্যান, শুরু ফ্রি-তে', sub: 'ফ্রি ট্রায়াল দিয়ে শুরু করুন। সেন্টার বড় হলে প্ল্যান বাড়ান।', free: 'ফ্রি', per: '/ {d} দিন', days: 'দিন', students: 'সক্রিয় শিক্ষার্থী', teachers: 'শিক্ষক', batches: 'খোলা ব্যাচ', branches: 'শাখা', unlimited: 'সীমাহীন', cta: 'প্ল্যান বেছে নিন', ctaFree: 'ফ্রি ট্রায়াল শুরু করুন', popular: 'জনপ্রিয়', loading: 'প্ল্যান লোড হচ্ছে…', failed: 'এই মুহূর্তে প্ল্যান লোড করা যায়নি।', features: { portal_logins: 'অভিভাবক, শিক্ষার্থী ও শিক্ষকের লগইন', waiting_list: 'অপেক্ষমাণ তালিকা', bulk_actions: 'বাল্ক অ্যাকশন', export_csv: 'CSV এক্সপোর্ট', priority_support: 'অগ্রাধিকার সাপোর্ট' }, note: 'পেইড প্ল্যানের টাকা SSLCommerz-এ অনলাইনে দিতে হয়। প্ল্যান শেষ হলেও তথ্য নিরাপদ থাকে — যেকোনো সময় নবায়ন করে চালিয়ে যান।' },
    cta: { points: ['১৪ দিনের ফ্রি ট্রায়াল', 'কার্ড লাগবে না', 'বাংলা ও ইংরেজি'], pricing: 'মূল্য দেখুন', staff: 'সেন্টারের মালিক বা স্টাফ? অ্যাডমিন প্যানেলে সাইন ইন করুন', portal: 'শিক্ষার্থী, শিক্ষক বা অভিভাবক? সাইন ইন করুন' },
    staffLogin: { link: 'সেন্টার লগইন', hint: 'সেন্টারের মালিক বা স্টাফ? অ্যাডমিন প্যানেলে সাইন ইন করুন' },
    faq: {
      title: 'প্রশ্ন ও উত্তর',
      items: [
        ['ফ্রি ট্রায়াল কি সত্যিই আছে?', 'হ্যাঁ। ফ্রি ট্রায়াল ১৪ দিনের, সীমা কিছু কম, কার্ড লাগে না। যেকোনো সময় পেইড প্ল্যানে যেতে পারবেন।'],
        ['শিক্ষক ও অভিভাবকদের কি কিছু ইনস্টল করতে হবে?', 'না। যেকোনো ফোন বা কম্পিউটারের ব্রাউজারেই সব চলে। সেন্টারের মালিক ও স্টাফ অ্যাডমিন প্যানেলকে অ্যাপের মতো ফোনের হোম স্ক্রিনে যোগ করতে পারেন এবং ইন্টারনেট ছাড়াও হাজিরা নিতে পারেন — নেটওয়ার্ক ফিরলে নিজে থেকেই পাঠিয়ে দেয়।'],
        ['অভিভাবকেরা কি অনলাইনে ফি দিতে পারবেন?', 'সেন্টার পেমেন্ট রেকর্ড করে এবং অভিভাবক প্রতিটির রসিদ পান। SSLCommerz-এ (কার্ড, মোবাইল ব্যাংকিং, নেট ব্যাংকিং) অনলাইন পেমেন্ট এরপর চালু হচ্ছে।'],
        ['প্ল্যান শেষ হলে কী হয়?', 'শেষ হওয়ার আগে রিমাইন্ডার পাবেন, আর পরে গ্রেস পিরিয়ড থাকে। মেয়াদ গেলে শুধু মালিক সাইন ইন করে নবায়ন করতে পারবেন; কিছু মোছা হয় না, নবায়ন করলেই সব ফিরে আসে।'],
        ['আমাদের তথ্য কি নিরাপদ ও গোপন?', 'প্রতিটি সেন্টারের তথ্য অন্য সবার থেকে আলাদা রাখা হয়, অভিভাবক শুধু নিজের সন্তানকে দেখেন, আর গুরুত্বপূর্ণ পরিবর্তন অডিট লগে লেখা থাকে।'],
        ['বাংলায় কি চলে?', 'হ্যাঁ — স্ক্রিন ও বার্তা বাংলা ও ইংরেজি দুটোতেই আছে, প্রত্যেকে নিজের ভাষা বেছে নিতে পারেন।'],
      ],
    },
  },
};
