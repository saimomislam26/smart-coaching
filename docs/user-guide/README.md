# Smart Coaching — User Guide

Step-by-step help for every kind of person who uses the product, in plain words. Each chapter has a **short video** (with subtitles on screen)
and the same steps in writing, so you can watch or read.

> Videos are in [`videos/`](videos/) (`.webm` — open in Chrome, Edge, Firefox or VLC). To re-record them after a screen changes, see [How the videos are made](#how-the-videos-are-made).

## Where to go (addresses on your own computer)

| Who | Address | Sign in with |
|---|---|---|
| Website, student / teacher / guardian portals | http://localhost:3200 | phone or email + password |
| Center staff (owner, accounts, academic, reception) | http://localhost:3100/login | phone or email + password + **center code** |
| Platform team (the company running the product) | http://localhost:3100/platform | email + password (no center code) |
| Test mailbox (all emails the system sends) | http://localhost:8025 | — |

## Ready-made demo center — to try everything by hand

Center code **`smart-demo`** · password for every account **`Demo12345`**

| Role | Sign in with | Where |
|---|---|---|
| Owner | `01800000001` | admin panel |
| Accounts manager (money only) | `accounts@smart-demo.example.test` | admin panel |
| Academic coordinator | `academic@smart-demo.example.test` | admin panel |
| Receptionist | `reception@smart-demo.example.test` | admin panel |
| Teacher | `teacher@smart-demo.example.test` | website |
| Student | `student@smart-demo.example.test` | website |
| Guardian (two children) | `parent@smart-demo.example.test` | website |
| Platform team | `admin@smartcoaching.local` / `Admin12345` | admin panel → /platform |

The data (4 teachers, 4 batches with 3 weeks of classes, 24 students, invoices and payments) is created by `node scripts/seed-showcase.mjs`.

---

## Chapters

| # | Chapter | Video | For |
|---|---|---|---|
| 1 | [Register a center and get approved](#1-register-a-center-and-get-approved) | `01-register-and-approve.webm` | new owner, platform team |
| 2 | [Set the center up](#2-set-the-center-up) | `02-owner-sets-up-the-center.webm` | owner |
| 3 | [A normal day: dashboard, attendance, announcements](#3-a-normal-day) | `03-owner-daily-work.webm` | owner, academic staff |
| 4 | [Fees, invoices and payments](#4-fees-invoices-and-payments) | `04-fees-invoices-payments.webm` | owner, accounts |
| 5 | [Staff accounts and permissions](#5-staff-accounts-and-permissions) | `05-staff-and-roles.webm` | owner |
| 6 | [Teacher portal](#6-teacher-portal) | `06-teacher-portal.webm` | teachers |
| 7 | [Student portal](#7-student-portal) | `07-student-portal.webm` | students |
| 8 | [Guardian portal](#8-guardian-portal) | `08-guardian-portal.webm` | parents |
| 9 | [The platform team](#9-the-platform-team) | `09-platform-team.webm` | platform team |

---

### 1. Register a center and get approved
Video: `videos/01-register-and-approve.webm`

1. Open the website → **Register**. Five short steps:
   1. **Who you are** — coaching center, school or solo tutor.
   2. **Name and place** — the *center code* is built from the name (students and staff use it to find you).
   3. **How you teach** — class-based, online, medium (Bangla / English version), curriculum. Tick *Set up Class 1–12 for me* to start with a ready academic structure.
   4. **Plan** — every plan starts with a free trial.
   5. **Owner account** — your name, email, mobile number and a password (8+ characters, letters and digits).
2. After **Create center** you see *Your center is ready*. The center waits for the platform team to approve it.
3. The platform team signs in at `/platform` → **Centers** → opens the new center → **Approve** → confirms in the box.
4. The owner now signs in at the admin panel with the mobile number, password and center code and lands on the dashboard.

### 2. Set the center up
Video: `videos/02-owner-sets-up-the-center.webm`

Work down the left menu:

1. **Academic** — levels, classes, subjects; add **rooms** (name and seats).
2. **Teachers** → *Add teacher* (name, mobile, email). *Invite* gives the teacher their own portal.
3. **Batches** → *New batch*: name and code → class and subjects → place, seats, dates. Then **Schedule** on the batch: day, time, teacher, room → *Add weekly class* → **Generate** to create the dated classes. The system warns if a teacher or room is already busy.
4. **Students** → *Add student* with a guardian (name, mobile, email). Use *Send login invite* so the student / guardian can sign in.
5. **Enrollments** → *New request* (student + batch) → **Approve**. Capacity is checked; a full batch refuses with a clear reason and can use a waiting list.

### 3. A normal day
Video: `videos/03-owner-daily-work.webm`

- **Overview** shows people, classes today, this month’s money and “needs your attention” cards (payments to check, forgive requests, attendance corrections, admissions).
- **Schedule** — week or month calendar. Click a class to take attendance, move or cancel it, or find a substitute.
- **Attendance** — mark in the class sheet (*Everyone else present* then *Save*), scan QR cards, approve corrections, download CSV / Excel / PDF reports, and manage teacher attendance and leave.
- **Batches → Announce** — one message to every student and guardian of a batch (bell, email, SMS where allowed). **Delivery log** shows what was delivered.

### 4. Fees, invoices and payments
Video: `videos/04-fees-invoices-payments.webm`

1. **Fees** — fee plans (monthly, one-time, installment), late fee, prices per batch or student.
2. **Invoices & payments** tabs:
   - **Where to pay** — bKash / Nagad / Rocket numbers, bank account, instructions.
   - **Who pays** — put a fee plan on a batch; every approved student is charged.
   - **Invoices** — choose the month → *Create invoices* (safe to repeat). *Take payment* for cash at the desk; a receipt is made.
   - **To check** — payments families reported (with transaction ID). *Approve* once you see the money, or reject with a reason.
   - **Discounts** — sibling, merit, promo codes.
   - **Reports** — dues, collections, revenue by month, cash for the day; all exportable.
3. Mistakes: *Entered by mistake* takes a payment back; *Forgive* waives part of an invoice (a second person approves); refunds go back by cash or bKash / Nagad / Rocket.
4. Online card/mobile payment (SSLCommerz) is only for a center paying the platform; students and parents pay the center directly.

### 5. Staff accounts and permissions
Video: `videos/05-staff-and-roles.webm`

- **Users** — add staff with a role; they receive an invitation code.
- **Roles** — ready-made *Accounts manager*, *Academic coordinator*, *Receptionist*, or build your own by ticking permissions. People see only the menu items their role allows.

### 6. Teacher portal
Video: `videos/06-teacher-portal.webm`

Sign in at the website. The menu on the left (tabs on a phone) has one section per page:
- **Overview** — next class, classes this week, your batches, today.
- **Classes** — upcoming classes, 10 a page; choose 7, 15 or 30 days.
- **Take attendance** — *Check in / Check out*, then *Open* a class and mark each student (10 names, then *Show more*); *Everyone else present* fills the rest.
- **Leave** — ask for days off with dates and a reason.
- **Account** — your details, center, signed-in devices, change password.

### 7. Student portal
Video: `videos/07-student-portal.webm`

Menu: **Overview** (next class, attendance %, fees due, next 5 classes) · **Classes** (10 a page, 7 / 15 / 30 days) · **Attendance** (percentage + classes 10 at a time) · **Fees** (bills and payments 5 a page, *I have sent the money* with the bKash / Nagad / Rocket reference, promo code, receipts, print an invoice) · **Account**. The bell shows notices; Bangla / English with one tap.

### 8. Guardian portal
Video: `videos/08-guardian-portal.webm`

One sign-in for all children. Menu: **Overview** · **My children** (a card per child) · **Classes** · **Attendance** (a card per child with its own pages) · **Fees** (all children together, 5 a page, promo code, payment report) · **Account**.

### Long lists
Everywhere in the product a list shows 10 rows at a time (5 in short side lists) with *Previous / Next* or *Show more*. Counts stop at "10,000+"; to find something in a very long list use the search box or a filter. Students are chosen by typing a name, code or phone.
- **Teachers, batches and students** are chosen by typing: a small search box sits beside the list, and only the matches are loaded (the first 20 are shown before you type).
- **Batch → People:** students 10 a page, waiting list 5 a page, each with its own search box; the waiting list always shows the true place in the queue.
- **Billing → Reports:** *Who owes* and *Payments received* are searchable, paged lists with the total always shown; the *Download* buttons give the complete list for Excel.
- **Audit log and Delivery log:** read newest first with **Newer / Older** buttons; there is no "total" because the log can be very long — use the filters (action, person, dates) to narrow it down.

### 9. The platform team
Video: `videos/09-platform-team.webm`

`/platform` — overview, **Centers** (approve, suspend, reactivate, usage vs limits) and **Plans** (price, limits, features).

---

## How the videos are made

The videos are recorded from the **real running screens** — no mock-ups — with a subtitle bar, a red cursor dot and title cards drawn on top.

```bash
scripts/up.sh                                  # start the stack
node scripts/seed-showcase.mjs                 # demo center with data
cd scripts/videos && npm i                     # once (playwright-core)
npx playwright-core install ffmpeg             # once (video encoder)
CHROME="C:/Program Files/Google/Chrome/Application/chrome.exe" node run-all.mjs
```

Scripts live in [`scripts/videos/`](../../scripts/videos/) — one file per chapter; edit the `v.say("…")` lines to change a subtitle.
Output goes to `docs/user-guide/videos/`.

