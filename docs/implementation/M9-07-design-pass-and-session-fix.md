# M9-07 — Design pass on the roughest screens, and the "logged out again and again" cause

## Sign-outs (root cause)
The gateway limited `POST /auth/refresh` to 10 calls a minute per IP (the same "strict" bucket as login and password reset), and the apps treated any non-OK refresh as "signed out". Each page load, tab, or expired access token costs one refresh, so a few quick navigations (or admin panel + portal side by side) hit HTTP 429 and sent the user to the login page.
- **Gateway:** `auth/refresh` is no longer a strict route (it needs a secret cookie, so it is not guessable); it uses the general limit. Test added.
- **Admin panel and website:** `restoreSession` now only signs the user out on a real 401. A 429, a 5xx or a network blip is retried up to 3 times (honouring `Retry-After`, max 4 s).

## Screens
- **Invoices & payments (admin):** a real table (Student with avatar · Invoice · Due date · Amount with "still due" · Status pill · actions). "Take payment" is the one visible button; Forgive, Ask to forgive, Print and Cancel invoice moved into the ⋯ menu. Phone layout uses labelled cards.
- **Academic structure:** levels, groups and subjects are tag chips with a count badge and pencil / × buttons instead of one long list.
- **Settings:** a sticky "jump to" bar (Operating days, Enrollment, Fees, …).
- **Teachers and Students:** the main button (Edit / Open) stays visible; invite / resend and delete moved into ⋯. "has login" no longer wraps. Users: the e-mail no longer breaks mid-word.
- **Student and guardian Fees (website):** a "Total due" summary band, invoice cards with a status stripe and pill, "being checked" badge, Pay buttons first and Print last, payment history as cards.

## Not done / notes
- `scripts/e2e/billing.mjs`, `waivers.mjs` and `print-invoice.mjs` click "Forgive", "Ask to forgive" and "Print invoice" directly; those buttons are now inside the ⋯ menu, so the scripts need an "open the menu" step before they are re-run.
- Not redesigned in this pass: Classes list in Academic, Billing sub-tabs, Audit log, Message templates, Deliveries, Overview.
