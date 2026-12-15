# M9-02 — User guide, demo center and feature videos (task 9.7)

## What was added
- **Demo center "Smart Demo Academy"** — `node scripts/seed-showcase.mjs` (center code `smart-demo`, password `Demo12345`): 4 teachers, 4 batches with weekly classes (3 weeks back, 4 ahead), 24 students with guardians, staff logins (accounts / academic / reception), teacher, student and guardian logins, attendance history, fee plans, invoices, payments, discounts, a family payment report, a forgive request, an exam fee, a partial refund and an announcement. The login table is printed at the end and lives in `docs/user-guide/README.md`.
- **User guide** — `docs/user-guide/README.md`: addresses and ports, demo accounts, nine chapters (register → approve → set up → daily work → money → staff → teacher → student → guardian → platform team).
- **Videos** — `docs/user-guide/videos/*.webm` (1280×720, about 3–4 minutes each). Recorded from the real screens with Playwright; a subtitle bar, cursor dot and title cards are drawn on top (`scripts/videos/lib.mjs`). One script per chapter; `node scripts/videos/run-all.mjs [01 02 …]` records them again.
  Videos 1–2 create a brand-new center each run (code `vid-xxxx`); videos 3–9 use the demo center.

## Notes
- Needs the Docker stack, the demo seed, Chrome (`CHROME=…`) and `npx playwright-core install ffmpeg` once.
- Steps that differ on screen are wrapped in `soft()` and skipped with a log line instead of stopping the recording.
- No API change, so no API-doc update. No product feature changed, so `docs/FEATURES.md` is unchanged.
- The videos are about 87 MB in total; move them to release storage if the repository should stay small.
