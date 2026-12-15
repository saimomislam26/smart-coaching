# M8-07 Accessibility checks

- `scripts/e2e/a11y.mjs` signs in and scans the sign-in page, center home, students, invoices & payments, attendance, schedule, and the public site (home, sign-in, sign-up) on a desktop and a phone screen. It checks: page language and title, exactly one main landmark and one visible heading level 1, a name on every button / link / field / picture, duplicate ids, tap targets of at least 32 px on a phone, and sideways scrolling.
- First run found small tap targets on the phone (the "Forgot password?" and "Have an invite code?" links, the theme button, the site logo link, the "Sign in" link on sign-up, the home "See the schedule" link). Fixed with padding and a non-shrinking theme button. The run now reports no findings.
- Not measured: a real Lighthouse score (the tool needs internet), colour contrast, and a screen-reader walk-through. Listed in `docs/MVP1-GAPS.md`.
