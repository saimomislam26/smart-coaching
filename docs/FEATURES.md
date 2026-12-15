# Smart Coaching — Feature List (what exists today)

Plain list, grouped by **who uses it**. Updated whenever a feature is added or changed.
Last updated: 2026-12-14 · richer landing page (preview, roles, pricing, FAQ) · platform dashboard split into a short Overview plus separate Revenue, Growth & mix, Usage, Renewals and Payments pages, with filters and paging · when a plan ends: a grace period set by the platform owner, a reminder banner, and an owner-only “renew now” page · tidier Invoices, Academic, Settings, Teachers, Students and student Fees screens; no more surprise sign-outs when the server is busy · teachers are notified when leave is decided, can see their leave history, and the teacher attendance + leave screens are redesigned · platform owner gets a full business dashboard (revenue, growth, mix, usage) · clicking a class on the Schedule opens a tidy pop-up window (details on top, attendance on the left, change / cancel / substitute / mark-taken on the right) · every search-and-pick box (class, group, teacher, batch…) now shows its matches right under the box as you type · new "Operating days" section in Settings · cancelling, completing or deleting a batch frees its teachers and rooms and cancels its upcoming classes · the admin panel and the website portals can be open and signed in at the same time in one browser · adding weekly classes now creates the dated classes straight away (teachers see them at once), days with the same time show as one line · redesigned "People" panel of a batch · portals use a slim header · a weekly class can be set for several days at once · top bar shows the centre logo, name and your role · class / group / price-rule pickers and sign-in history paging, only the latest 3 sessions shown · Covers: every long list paged (batch students and waiting list, who owes, payments received) with search, search-as-you-type pickers for teachers / batches, newer / older paging for the audit trail, delivery log and payments, CSV downloads that read in steps, portal menus for student / teacher / guardian, paged lists + search pickers + list indexes, installable app + offline attendance, revenue and cash reports, attention card on the center home, fees-due tile, price check, partial refunds, promo codes, one payment for several invoices, paying for the plan at sign-up, money card on the home page, printable invoices, forgive requests, money reports, admission fee on joining, one-off fees, fee plans, invoices, manual payments, receipts, reversals, discounts, late fees, automatic billing, fee messages (online payment through the center's own SSLCommerz account is built but its screens are hidden for now), audit lines for role changes and sign-ins, 90-day delivery-log clean-up, message templates, delivery log, notification choices and batch announcements, audit log page, notification bell and inbox, Excel/PDF attendance export, teacher leave + monthly-hours screens, admin panel design pass (responsive lists, grouped menu) + M4 attendance (class sheets, QR cards, corrections, reports, teacher attendance, emails) + M0 foundation + M1 (1.1–1.15) + plans/expiry, Cloudinary files, EmailJS emails, role portals + M2 academic structure (levels, classes, subjects, rooms, batches) + M3 people & enrollment (students, guardians, teachers, enrollment approval, waiting list). Plan: `docs/06-PHASE1-TASK-PLAN.md`.

**Legend** — ✅ usable on screen (UI) · 🔌 works through the API only (no screen yet) · 🔜 planned next (see plan)

---

## 1. Visitors (not signed in) — Website `:3200`
- ✅ Landing page: what the product does, a sample dashboard preview, highlights, what each person (owner, teacher, student, guardian) gets, more features, how it works, portals, **live plans and prices** (taken from the plan list; picking one opens sign-up with that plan chosen) and common questions — in Bangla and English
- ✅ Register a coaching center or a solo tutor in a guided 5-step form (who you are → center details → how you teach → **choose your plan** → your owner account); each step is checked before moving on, you can go back without losing anything, you can tick **“Set up Class 1–12 for me”** to start with the usual Bangladesh classes, groups and subjects, and the page then says the center is waiting for approval
- ✅ **Choose a plan when you register:** free trial (14 days) or Basic / Standard / Premium (30 days). A paid plan is paid on SSLCommerz right after you submit (see below); free trial needs no payment. The plan **end date is saved automatically when you register** and shown on the confirmation page; the platform team can adjust it. Each plan shows its numbers and what it includes.
- ✅ **Accept an invitation** on the website (`/invite`): the link in the invitation email opens it with your details filled in; you type the code and choose your password
- ✅ Choose Bangla or English (one click, remembered)
- ✅ Light and dark mode
- ✅ Forgot password: get a 6-digit code by email, set a new password (a short code or weak password is explained right away, before anything is sent)
- ✅ Sign in page

## 2. Everyone with an account (student, teacher, guardian, staff, platform team)
- ✅ Sign in with mobile number (any Bangladesh format) or email
- ✅ **Notification choices (center owner):** in Settings → Notifications choose email on/off, in-app bell on/off, and whether to tell people about class changes, announcements and attendance alerts. People who have a login but no email still get the bell message
- ✅ **Notification bell:** a bell with an unread count (top of the admin panel, top of your portal). It lists class changes (cancelled, moved, new teacher), absences and low-attendance notices, and plan alerts for the owner; click one to open it, or "Mark all as read". Works in Bangla and English. (People without a login still get the email.)
- ✅ Stay signed in after page reload; sign out (two tabs refreshing at the same moment no longer sign you out — only a replayed old token after ~10 seconds does)
- ✅ Friendly error messages in Bangla and English (wrong password, locked, suspended center, etc.)
- ✅ Asked for the center code only when the same number exists in more than one center
- 🔌 Change my password (other devices get signed out)
- 🔌 See my signed-in devices and sign one out
- 🔌 See my own login history (successes and failures)
- 🔌 Sign out of all devices
- 🔌 See my profile, roles and permissions

## 3. Students — Website `/student`
- ✅ **A menu of its own sections** instead of one long page: Overview, Classes, Attendance, Fees, Account. Classes, attendance records, bills and payments are shown 10 (bills / payments 5) at a time with Previous / Next
- ✅ After signing in you see **your own page**: your name, your center (logo, code, contact), your account details, the devices you are signed in on (sign out the others), and change your password
- ✅ The home page and header recognise you ("My portal" instead of "Sign in")
- ✅ **Upcoming classes** (next 7 days) of the batches you are enrolled in: time, subject, teacher, room, "cancelled" and "substitute teacher" tags, online-class link
- ✅ **Your attendance**: your percentage and your latest classes (present, late, absent, excused)
- ✅ Your **ID card with a QR code** is printed by your center; you scan it at the door instead of signing a sheet
- ✅ If you are marked absent (and have an email), you get an email about it, and a monthly attendance summary
- 🔌 **Pay online** (built, screen hidden for now): card, mobile banking or net banking on SSLCommerz's page, with the receipt right after
- ✅ **Your fees:** what is due and where to send it; report a bKash / Nagad / Rocket / bank payment with its transaction ID; see whether it was accepted, and print the receipt
- ✅ **Fee messages:** in the app and by email when a fee is billed, a payment is accepted, rejected or taken back, or a fee is overdue

## 4. Teachers — Website `/teacher`
- ✅ **A menu of its own sections** instead of one long page: Overview, Classes, Take attendance, Leave, Account. Classes are shown 10 at a time; a class sheet shows 10 names then "Show more"
- ✅ After signing in you see your own page: your details, your center, signed-in devices, change password; sections for *My batches, Today's schedule, Attendance sheets* (empty until your center assigns you)
- ✅ Accept your invitation from the email link
- ✅ **Your upcoming classes** (next 7 days) — as the class's teacher or as a substitute; you can mark your own classes as taken from the API
- ✅ **Take attendance on your phone**: open your class, mark each student (present / late / absent / excused / left early), or "everyone else present"
- ✅ **Check in and check out** each day from a **My day** card that shows today's status and your in / out times; you are shown as late if your first class already started
- ✅ **Ask for leave** for a date range; the center approves or rejects it — you get a bell notification (and an email) with the decision, and **My leave requests** keeps your full history (all / waiting / approved / not approved, 5 at a time)
- 🔜 My batches with real data

## 5. Guardians — Website `/guardian`
- ✅ **A menu of its own sections** instead of one long page: Overview, My children, Classes, Attendance (a card per child), Fees, Account — each list 10 (bills / payments 5) at a time
- ✅ After signing in you see your own page: your details, your center, **how many students are linked to you** (or a clear message if none yet), signed-in devices, change password
- ✅ Account is linked to specific students; the system only ever allows access to *those* students (enforced in the sign-in token)
- ✅ **Your children's upcoming classes** (next 7 days), each center separately when you have several
- ✅ **Your children's attendance**: percentage and latest classes for each child
- ✅ An **email when a child is marked absent**, when attendance drops below the center's level, and a monthly summary
- 🔌 **Pay online** (built, screen hidden for now) on SSLCommerz's page, with the receipt right after
- ✅ **Your children's fees:** what is due and where to send it; report a payment with its transaction ID; see whether it was accepted, and print the receipt
- ✅ **Fee messages:** in the app and by email when a fee is billed, a payment is accepted, rejected or taken back, or a fee is overdue

## 6. Center owner & staff — Admin panel `:3100` (`/center`)
**On screen**
- ✅ Sign in to the admin panel
- ✅ Dashboard shell (empty tiles until data features arrive)
- ✅ **Your plan** on the overview: plan name, the exact end date and time, days left (amber and a warning in the last 3 days); you also get an email 3 days before it ends
- ✅ Forgot password; **accept an invitation** (an invited person enters the code they received and chooses their own password, then signs in)
- ✅ **Center profile:** edit name, phone, email, district/address, default language, mediums and curricula
- ✅ **Logo & banner:** upload a PNG/JPEG/WebP logo (up to 2 MB) and banner (up to 5 MB), replace or remove them; wrong type/size is explained on the spot, and a friendly message appears if file storage is down
- ✅ **Branches:** list, add, rename, deactivate/activate, delete; the main branch is protected; extra branches need the "Multiple branches" feature switched on (the screen explains this)
- ✅ **Settings** — one card per section, saved separately, each checked for valid values and versioned (if someone else changed it you are told and shown their values): enrollment rules (approval always required), fee defaults, attendance rules, notification preferences, feature switches, branding colour/tagline, ID/invoice/receipt number formats, grading scale
- ✅ **People:** search and filter staff/teachers/others, invite by phone or email (they set their own password with a code), edit details, suspend/activate, send a password-reset code, change roles (whole center or limited to one branch)
- ✅ **Roles & permissions:** see the standard roles and what they allow; create, edit and delete custom roles with a tick-list of permissions; permissions you don't hold yourself are greyed out (nobody can give out rights they don't have); a role still in use can't be deleted
- ✅ **Academic structure:** education levels, groups (Science / Commerce / Humanities), subjects (with search), classes (per medium, with their subjects — a subject can be limited to one group) and classrooms per branch; add, rename, delete; an item that is still used (e.g. a level with classes) can't be deleted and the screen says why
- ✅ **One-click starter structure:** import Class 1–12, four education levels, the three groups and the usual subjects for each class (also offered when you register); importing again never creates duplicates and keeps what you already typed
- ✅ **Batches:** list with search and filters (status, mode, class), a 3-step create/edit form (basics → class & subjects → mode, seats, dates), group or one-to-one (always one seat), at the center / online / hybrid (with class link), start and end dates
- ✅ **Announce to a batch:** from a batch's "⋯" menu write a title and message; it goes to the batch's students, their guardians and its teachers — by email and in the app bell — and the list of what was sent before is shown. It also appears in the audit log
- ✅ **Batch lifecycle:** Draft → Open → Running → Completed (or Cancelled, and back to Draft); a batch needs a subject before it opens; completed/cancelled batches are locked; open/running batches can't be deleted
- ✅ **Duplicate a batch** into a new draft (subjects and teachers copied, next free code, change name/dates as needed)
- ✅ **Plan limits that are really enforced:** active students, teachers, open batches, branches and rows per import file; a clear message appears when one is reached (the owner is told the plan and the number, everyone else only "contact the center owner")
- ✅ **What each plan includes** (waiting lists, bulk actions, CSV export, parent/student/teacher logins, priority support) — an ability the plan lacks is explained; the owner is told which plan has it
- ✅ **Your plan and usage** on the overview — **owner only**: price, end date, a bar for each number used against its limit (amber from 80%, red when full) and a list of what is included; staff never see the plan, its price or its numbers
- ✅ **Plan alerts by email:** the owner is emailed when the plan is about to end, has ended, or a number is almost full (90%) or full (once a week per number); the owner can tick other roles (e.g. accounts manager) to be told too
- ✅ **Fees (owner and accounts manager):** create fee plans (monthly, per subject, per class held, one time, installments, admission, exam and more) with due day and late fee settings; set a different price for a class, batch, subject, teacher or branch; check what an enrolled student would be charged
- ✅ **Billing students:** put a fee plan on a batch, create a month's invoices (never twice), see who owes what and what is overdue, cancel an invoice made by mistake
- ✅ **Collecting money:** take cash, bank or mobile-wallet payments (also part payments) with a printable receipt; check and approve or reject the payments students and guardians report; set the bKash / Nagad / Rocket / bank numbers they see; the receipt opens ready to print as soon as a payment is taken or approved
- 🔌 **Online payment** (built, screen hidden for now): put in your own SSLCommerz Store ID and password (stored locked, never shown again), test the connection, and families pay online straight into your account; doubtful payments wait for you to check
- ✅ **Fixing money mistakes:** take back a payment entered by mistake or record that money was returned; forgive part or all of what is due
- ✅ **Install the admin panel as an app on a phone** (Add to home screen) and **take attendance without internet**: marks are kept on the device, a strip says how many are waiting, and they are sent automatically when the connection is back
- ✅ **Revenue by batch or subject and a cash summary** (money received and returned by cash / bKash / Nagad / Rocket, with discounts and forgiven amounts) on the Reports page; download for Excel or print as PDF; every download is noted in the activity log
- ✅ **The center home loads in one call and keeps working if one part is down** (it shows a short notice and the rest)
- ✅ **"Needs your attention" on the center home:** counts of payments to check, forgive requests, attendance corrections and admissions to approve (only what the person may act on, their own kind of work first), plus the longest-overdue students
- ✅ **Fees due at a glance:** students and guardians see what is owed in the summary tiles at the top of their home page
- ✅ **Price check:** before any invoice is made, staff see what a student pays this month after discounts (Discounts page), and a family sees "Next bill" on its fees page
- ✅ **Money goes back by cash or mobile banking** (bKash, Nagad, Rocket), chosen when returning it; online payment is only for centers and teachers paying the platform
- ✅ **Partial refunds:** give back only part of a payment (one payment, any number of times); the invoice owes that amount again, reports count only what is kept, and the family sees "Partly returned"
- ✅ **Promo codes and discount dates:** create a promo code (optionally limited to a number of students and to dates); a family types it on their fees page, or staff enter it for a student; it lowers the next invoices, once per student. Every discount can also have start and end dates
- ✅ **Discounts:** scholarships and special discounts for chosen students, and an automatic sibling discount
- ✅ **Money on the home page:** people who may see fees get a "Money this month" card (billed, received, overdue) on the center home, linking to the reports
- ✅ **One payment for several invoices:** a family pays a few months (or an exam fee with the tuition) in one go; the money is spread over the chosen invoices, oldest first, each invoice gets its receipt, one combined receipt can be printed, and the parts are accepted or taken back together
- ✅ **Print an invoice:** staff, students and guardians can open any invoice as a clean page (lines, discounts, payments, balance) and print it or save it as a PDF
- ✅ **Forgive requests:** staff without approval rights can ask to forgive part of an invoice; another person with approval rights approves or refuses it (nobody approves their own request)
- ✅ **Money reports:** a billing page with this month billed / received / still to receive / overdue, a six-month chart, who owes and for how long, the biggest dues, and two lists you can search and page through (**who owes**, **payments received** for a chosen period) with the total always shown, plus downloads of the full lists that open in Excel
- ✅ **Admission fee on joining:** when a student joins a batch that has an admission/registration/one-time fee, its invoice is made at once (can be switched off)
- ✅ **One-off fees:** bill an exam, book, admission or any other charge to a whole batch or to chosen students (never twice for the same thing)
- ✅ **Late fees and automatic billing:** late fees are added by themselves after the grace days; each month's invoices can be created automatically; students who join a billed batch get the fee, and those who leave stop being billed
- ✅ **Calmer screens:** plain page titles, a quieter menu, tables that turn into cards on phones and tablets, and fields that wrap instead of overlapping
- ✅ **Pay while signing up:** choosing a paid plan on the sign-up page sends you to SSLCommerz (card, mobile banking, net banking); the center is activated only after the payment is confirmed, and a failed or cancelled payment can be tried again from a result page (a free plan needs no payment)
- ✅ **Pay for your plan online:** renew the plan on SSLCommerz with card, mobile banking or net banking; time is added after the end of the current plan, a center suspended for an ended plan comes back at once, and the payment history is shown (works once the platform's own SSLCommerz account is set)
- ✅ **Money in the activity log:** who accepted, rejected, took back, forgave or discounted what
- ✅ **Students:** add (with a guardian in one go), automatic ID (format set in Settings), search by name / phone / ID (Bangla names work), filter by status and class, edit, change status (active / inactive / suspended / alumni), delete (not while enrolled); each student has a QR token for later attendance cards
- ✅ **Guardians:** several per student with a relation and one primary; add or unlink from the student page
- ✅ **Teachers:** add with subjects, branches, employment type and weekly availability; search and filter; see each teacher's workload (batches, students, free hours); a teacher still in a batch can't be deleted
- ✅ **Batch people:** the teachers of a batch (main or assistant — add one by typing a name), its approved students (10 a page, with a search box) and its waiting list (5 a page, with a search box and the true place in the queue), from the Batches page
- ✅ **Schedule:** a calendar (day / week from Saturday / month) of every class with filters by batch and teacher, holidays and closed days shown; **weekly classes** per batch (day, time, subject, teacher, room) from the Batches page, then **generate the dated classes** for any period (holidays and closed days skipped; generating again never makes duplicates); **one-time** extra / makeup classes
- ✅ **No double booking:** a teacher or a room can never be in two classes at once — you are told who is busy and when (also enforced by the database, so two people saving at the same moment cannot both win); back-to-back classes are fine
- ✅ **Students, guardians and teachers are emailed about class changes:** a class cancelled (with the reason), moved (old and new time, new room, online link), a substitute teacher (the families, the substitute and the original teacher each get the right message), and the announcement a teacher writes after a class; one email per address (a parent of two children gets one), in the center's language; nothing is sent for a class that already started, when nobody has an email, or when the center switched email notices off in Settings
- ✅ **Change, move, cancel:** edit a class, move it (the old one is kept as "moved"), cancel it with a reason (the slot is freed); **substitute teacher** with suggestions (free teachers, subject teachers and available ones first); mark a class as taken with topic, remarks and an announcement for students
- ✅ **Attendance sheet:** open any class in the Schedule and mark each student (present / late / absent / excused / left early) with a reason for absences, or tick "everyone else present"; it opens 30 minutes before the class and closes after the days set in Settings
- ✅ **QR scanning:** print each student's **ID card with a QR code** (and replace a lost one — the old code stops working); scan it with the browser camera (or type the code) to mark the student present, or late after the minutes set in Settings; scanning twice changes nothing, and a card from another center or a replaced card is refused
- ✅ **Corrections:** after the editing time has passed, a change is a request with a reason; a manager approves or rejects it from the Corrections tab
- ✅ **Attendance reports:** per batch (percentages, date range), students below the center's level, one student's history; each can be downloaded as CSV
- ✅ **Teacher attendance:** a day sheet with a day switcher, a count of present / late / absent / on leave, a search box, and one-tap status buttons for every teacher (in, out, classes that day); approved leave shows as leave
- ✅ **Attendance report as Excel or PDF:** download a batch's report as an Excel file, or print it / save it as PDF
- ✅ **Teacher leave and month view:** leave requests have their own page — filter by waiting / approved / rejected (with counts), search a teacher, pick dates, see each request as a card, 8 at a time with Previous / Next; approve or reject (the teacher is notified), file leave for a teacher, and see a teacher's month (days present / late / absent / on leave and hours worked)
- ✅ **Absence and low-attendance emails:** guardians (and the student if they have an email) are emailed when a student is marked absent, when attendance falls below the level in Settings (at most once every two weeks) and a monthly summary — only if the center keeps absence notices and email on
- ✅ **Enrollment with approval:** request a seat (regular, trial or temporary with an end date) → owner/admin approves or rejects; the screen refuses a full batch, a duplicate, a closed batch, an inactive student, or more batches than your setting allows; withdraw, move to another batch in one step, or enroll again later; every step is kept in a history
- ✅ **Waiting list:** put a student on a full batch's list, then "give a seat" when one frees up — that creates a new request that still needs approval
- ✅ **Invite a guardian or teacher to sign in:** one button on the student page (guardian) or the Teachers list; they get a code by email (so they need an email address), set their own password, and can invite again (re-send) until they have
- ✅ **One login for all your centers (guardian and student):** if two centers invite you with the same email, accepting the second invitation with your existing password adds that center to the same login; signing in then shows a card for each center (its logo and name, what you are there, number of children) — open one and you see only that center's children and records; "Switch center" in the portal (or the "My centers" page) moves between them without typing the password again; changing or resetting the password changes it for all of them
- ✅ **Student login:** a student with an email can be invited to sign in (button on the student page) and sees their own class and batches; young students without an email are served through their guardian
- ✅ **Guardian portal shows their own children** (name, ID, class, batches); an unlinked child disappears at once and the guardian is signed out so no old access lingers
- ✅ **Import students and teachers from a CSV file:** download the template, fill it and upload it as an Excel (.xlsx) or CSV file — it runs in the background with a progress bar and tells you which rows had problems and why (you can download just the problem rows to fix and re-upload); classes, branches and subjects are matched by name, brothers and sisters share one guardian, Bangla names work
- ✅ **Photos:** add, change or remove a student's or teacher's photo (PNG/JPEG/WebP, up to 2 MB); a guardian sees the photo of their own child
- ✅ **Teacher weekly availability:** set the times a teacher can take classes, per day of the week, in the teacher's edit form
- ✅ **Bulk actions:** tick many students to change their status or request seats in a batch for all of them at once; each student is reported separately
- ✅ **Export to CSV:** students (with the current search/filters, guardian and batches) and teachers; every export is recorded in the audit trail
- ✅ Teachers see only the students of their own batches; branch-limited staff see only their branch's students
- ✅ Everything above in **Bangla and English**

**Through the API only (no screen yet)**
- 🔌 **Business models** (class-based, subject-based, online, multi-branch) can be edited through the API; the profile screen shows the other fields
- ✅ **Operating days** (Settings): choose which weekdays the center (or one branch) is open and the hours; closed days get no generated classes (Friday closed by default) · 🔌 holidays and closures (no screen yet)
- 🔌 **Academic years:** create, edit, choose the current one
- 🔌 **Security views:** center-wide login history, active sessions, force-sign-out a session
- 🔜 SMS (planned for MVP 2; class and attendance notices go by email now), working without internet, financial reports
- ✅ **Audit log (owner only):** a page listing who did what in the center — enrollment approvals and rejections, settings changes (with before / after), deleted students and teachers, attendance corrections, role and user changes (roles created / changed, someone's roles changed, users suspended or given a password reset), sign-ins and failed sign-in attempts, exports and imports. Filter by kind of action (including "Users and roles" and "Sign-ins"), person and dates, open the details, and download as CSV Read newest to oldest with **Newer / Older** buttons; pick the person by typing a name.
- ✅ **Delivery log (owner only):** a page listing every email your notices tried to send — subject, kind, who it was for (address partly hidden), and whether it was sent, failed (with the reason) or not sent (test address / email not set up). Counts on top, filter by status, kind and dates; entries older than 90 days are removed automatically **Newer / Older** buttons walk back through the whole log.
- ✅ **Message templates:** reword the notices your center sends — class cancelled, class moved, student absent, low attendance, monthly summary, batch announcement — separately in English and Bangla. Click placeholders like {name}, {class}, {when} to insert them, see a live preview with sample values, save, or go back to the standard wording

## 7. Platform team — Admin panel `:3100` (`/platform`)
- ✅ Sign in to the admin panel (platform accounts only)
- ✅ **Dashboard pages with filters and paging:** the Overview shows only the basics (revenue, centers, what needs attention); **Renewals** (plans ending in 7/30/60/90 days, in grace, lapsed), **Payments** (filter by outcome, purpose, plan, center, dates; totals), **Usage** (each center's students, teachers, batches, classes, attendance), **Revenue** and **Growth & mix** charts each have their own sidebar page
- ✅ **Business dashboard:** revenue (30 days, by month, by plan, by payment channel), estimated monthly recurring income, paying vs trial centers, growth of centers, plan / status / district / size mix, platform-wide students, teachers, classes and attendance, biggest centers, plans ending soon and recent payments — every chart also as a table, light and dark
- ✅ **Overview:** number of centers (total / waiting for approval / active / suspended / new in 30 days) and a "waiting for approval" shortlist
- ✅ **Centers list:** search by name, code or phone; filter by status and type; pending centers first; paging
- ✅ **Center details:** contact info, type, registration date, branches, switched-on features
- ✅ **Approve** a new center, **suspend** it (everyone is signed out at once and blocked), **reactivate** it — each asks for confirmation
- ✅ **Plan end date is filled in automatically at registration** (today + the plan period) and shown in the centers list and on the center page, even while the center waits for approval; approval keeps it
- ✅ **Plans and prices are yours to edit:** a Plans page lists every plan with its price, period, numbers (students, teachers, batches, branches, import rows), included abilities, Bangla/English names and how many centers use it; add a plan, change anything (applies to every center on the plan at once), hide a retired plan from sign-up, delete one nobody uses
- ✅ **Assign a plan** (any plan in the catalog, also a hidden one) and **change the end date and time by hand** at any time; see how many days are left, and whether a suspension was manual or because the plan ended
- ✅ **Grace period (platform owner):** the platform owner chooses how many days (0–60, default 3) a center keeps working after its plan ended; the owner sees a “renew now” banner and gets one email on the end day
- ✅ **Plan ended:** after the grace days only the center owner can sign in and sees a single page to renew online (everything is kept); others see “the plan has ended — the owner can renew”; paying brings the center back at once
- ✅ **Plans end by themselves:** at the exact end moment (within ~15 seconds) the center is suspended automatically — everyone is signed out and blocked — and the owner is emailed; the platform team can still **suspend manually any time**
- ✅ Giving a plan-ended center a new future end date **brings it back automatically**; reactivating without extending is refused with a clear message; a center suspended by hand stays suspended until reactivated
- ✅ Bangla / English, light / dark, sign out
- 🔌 Platform staff accounts: list, and invite a platform admin or a read-only support person (they set their own password with a code)
- 🔌 Support users can view centers but cannot approve, suspend or change plans
- 🔜 Usage numbers (students, teachers, SMS), support tools, audit log

## 8. Behind the scenes (every user benefits)
- ✅ **Long lists stay fast:** every list is shown a page at a time (10 rows; 5 in short side lists); counts stop at "10,000+"; paging deeper than 10,000 rows asks you to search or filter; students are picked by typing a name (never a huge drop-down); new indexes keep each page quick with a million records
- ✅ **Separate data per center** — one center can never see another's data (enforced twice: in the API and again by the database itself, for both sign-in/users/roles and center data)
- ✅ **Automatic cross-center leak check:** an automated test tries every endpoint as a different center and fails the build if anything leaks or changes (new endpoints are covered automatically)
- ✅ **New center set-up is automatic:** main branch, default settings, calendar, current academic year, owner account, and the center's own copy of the standard roles
- ✅ **Attack tests run automatically:** forged or edited sign-in tokens, password-guessing, code-guessing and "give myself more rights" attempts are all tried by automated tests and must fail
- ✅ **Safe sign-in:** passwords hashed (argon2id); account locks 15 min after 5 wrong tries; stolen-token detection; 15-minute access tokens; passwords/codes never written to logs
- ✅ **Password codes** are hashed, expire in 10 minutes, allow 5 attempts, and are limited to 5 per hour
- ✅ **Rate limiting** at the edge (stricter on sign-in/register/password routes)
- ✅ **Approval policy for new centers:** a new center starts as "pending" and its owner cannot sign in until the platform team approves it (can be switched off locally for development)
- ✅ **Email (EmailJS) is live:** one-time codes, invitations (with a link), "center approved", "plan ends soon" (3 days before) and "plan ended" emails, in Bangla or English. **Every code and notice goes by email for now** — registration asks for an email, and a guardian or teacher can be invited only if they have one. SMS comes later (MVP 2, see `docs/08-MVP2-BACKLOG.md`)
- ✅ **Images (Cloudinary) are live:** logo, banner and student/teacher photos go straight from the browser to your Cloudinary account with a server-made signature and are served from there; replaced or removed pictures are deleted from Cloudinary too
- ✅ **Academic and people data is separate per center** like everything else: one center can't see or point at another center's classes, subjects, batches, students, teachers or enrollments (checked by the automatic leak test, including every reference field one by one)
- ✅ **Logs** written in new files every 10 minutes, with request IDs to follow one action across services
- ✅ **Runs entirely in Docker** with one command (`scripts/up.sh`); each service has its own database
- ✅ **API reference + Postman collection** (`docs/api/`)
- ✅ Event messages between services (e.g. "center created") with retries and de-duplication

---

## Demo accounts (dev only)
| Who | Login | Password |
|---|---|---|
| Student / Teacher / Guardian | 01700000003 / 01700000002 / 01700000004 | Demo12345 |
| Center owner | 01700000001 (or owner@demo.local) | Demo12345 |
| Platform admin | admin@smartcoaching.local | Admin12345 |

nila@example.test
guardian@example.test



Ports

What	Address
Admin panel (center staff)	http://localhost:3100/login
Website, student/guardian/teacher portals	http://localhost:3200/login
Platform team	http://localhost:3100/platform
API gateway	http://localhost:4100
Test mailbox (Mailpit)	http://localhost:8025
Internal services	auth 4101, core 4102, billing 4103, notify 4104
Accounts — the center is Smart Demo Academy, and every center account uses password Demo12345.

Admin panel: enter center code smart-demo on the login page.
Owner: 01800000001 or owner@smart-demo.example.test
Accounts manager: accounts@smart-demo.example.test (money pages only)
Academic coordinator: academic@smart-demo.example.test
Receptionist: reception@smart-demo.example.test
Teacher: teacher@smart-demo.example.test, Mr Anwar Hossain.
Student: student@smart-demo.example.test
Guardian: parent@smart-demo.example.test, who has two children and gets the sibling discount.
Platform team: admin@smartcoaching.local / Admin12345
Data in it

4 teachers and 4 batches with weekly classes for 3 weeks back and 4 weeks ahead.
24 students with guardians.
30 invoices over two months: some paid in full, some part-paid, some due.
Discounts, a bKash family payment report, a waiver request, an exam fee, a partial refund and a batch announcement.