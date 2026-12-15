# MVP 2 backlog (decided / deferred on purpose)

Things the owner decided to do **after** the MVP is developed, plus gaps found on the way. Order inside a section is not a priority order.

## 1. SMS provider (owner decision, 2026-11-09: "after development, in MVP 2")
**Today (MVP 1): every code and notice goes by EmailJS.** The Notify service already sends one-time codes (invitations, password reset), "center approved", "plan ends soon / ended" through EmailJS. A phone number alone cannot receive a code, so:
- the registration wizard **requires an email** for the owner;
- guardians and teachers can be invited to sign in **only when they have an email** (the invite button explains this);
- staff invited by phone only get no code (the SMS stand-in only logs it) — give them an email.

**MVP 2 work:**
1. Choose the Bangladesh SMS provider / gateway (price per SMS, sender ID / masking, delivery reports, bulk API) and get its credentials.
2. Replace the SMS stand-in in `services/notify/src/email/handlers.ts` (`smsMock`) with a real sender behind the same kind of port as `EmailSender`; keep the "mock" for development; retry + dead-letter like email; mask numbers in logs.
3. Send codes by SMS **and** email as the account allows (the Auth event `auth.otp.requested` already carries `channel`, `to` and `email`).
4. Make email optional again where SMS can replace it (registration, guardian/teacher/staff invites) — remove the "needs an email" rules and texts.
5. New SMS notifications: attendance alerts to guardians, fee due/overdue reminders, receipts, class changes, announcements; per-center sender name; per-plan SMS quota and usage numbers (the platform "usage" screen is planned in the platform section); opt-out per guardian.
6. Cost control: count messages per center, stop at quota, show remaining quota to the owner.

## 2. People and identity
- **Done (M3-06):** one login for a guardian/student across centers (email is the key). Still open: teachers and staff who work in several centers keep one login per center; accounts are joined by email only (no phone matching until SMS exists); no way to detach a center from a login.
- **Student portal data** beyond class and batches (attendance, fees, schedule) comes with the later modules; young students without an email are served through their guardian.
- Changing a guardian's phone/email after the account exists does not update the login's contact.

## 3. Import / export
- Column-mapping and preview step for imports (today: template → upload → report); server-side `.xlsx` (today it is read in the browser, first sheet only).
- A screen for the **audit trail** (exports, bulk changes, imports are recorded, but there is no viewer).
- Student profile as tabs (attendance, invoices) once those modules exist.

## 4. Platform
- Real payment gateway for plans (the demo payment is simulated; owner decision: payment comes later). The plan matrix (prices, numbers, abilities) is implemented and enforced but the **prices are suggestions** until the owner confirms them.
- New plan abilities for modules that do not exist yet (attendance with QR, fees, reports, SMS credits) are added to the fixed ability list (`PLAN_FEATURES`) when those modules ship, then switched on per plan in the Plans page; a staff-logins number per plan needs Auth and Core to share the plan.
- Plan alerts by SMS (today: email only) join the SMS work in section 1.
- 2FA (reserved endpoints), usage numbers, support tools.
