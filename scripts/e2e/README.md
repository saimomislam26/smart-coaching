# Browser tests (real screens, real stack)

These drive the real website/admin panel in headless Chrome against the Docker stack (`scripts/up.sh`). They are **not in CI yet** (CI has no stack); run them by hand after changing a screen.

```bash
cd scripts/e2e && npm install            # playwright-core only; uses the Chrome already on your machine (/usr/bin/google-chrome)
node admin-center.mjs                     # profile, branches, settings (+version conflict), users, roles, Bangla  — 32 checks
node register-wizard.mjs                  # 4-step registration wizard at phone width — 15 checks (creates one throw-away tutor)
node invite.mjs                           # invite → accept on /invite → sign in (reads the code via `docker exec` from the Auth outbox) — 10 checks
node fake-cloudinary.mjs &                # stand-in for Cloudinary on :9099 (only if you have no real Cloudinary keys)
node upload.mjs                           # logo/banner upload through the real UI: sign → POST → check → view → replace → remove
node fake-emailjs.mjs &                   # stand-in for EmailJS on :9098 (records what would be emailed: GET :9098/__sent)
node plans-lifecycle.mjs                  # sign up (paid plan) → approve → plan card → reminder → auto-suspend at the exact moment → reactivation rules (~2 min, 21 checks)
node portal.mjs                           # website: header/home by sign-in state, each role's portal, role switch, invite email → link → sign in (27 checks)
node academic.mjs                         # M2 screens: starter import, levels/groups/subjects/classes/rooms, batch wizard, status flow, plan limit, duplicate, filters, Bangla, phone width (39 checks; throw-away "E2E Acad …" centers)
node people.mjs                           # M3 screens: teachers, students (+guardians), batch people, enrollment request → approval, full batch, waiting list, Bangla, phone width (45 checks, incl. photos and teacher availability — photos need the fake Cloudinary wired into Core; throw-away "E2E People …" center)
node logins.mjs [--ui]                    # M3 logins through the whole stack: invite guardian/teacher → code from Notify's dev log → accept → sign in → own children/students only → unlink cuts access (29 checks with --ui; needs docker + MOCK_SMS_LOG_BODY=true)
node bulk.mjs                             # M3 import/bulk/export screens: CSV upload with good + bad rows → background job → row report + problem-rows download, tick students → bulk status / seat requests, export CSV, teacher import, Bangla, phone width (29 checks, incl. a real .xlsx from fixtures/; throw-away "E2E People …" center)
node centers.mjs [--ui]                   # one login, many centers: two centers invite the same guardian email → join with the existing password → sign-in offers both centers (name from Core) → each shows only its own child → switch → student login; --ui adds the website cards/switcher (27 checks; waits for the gateway's sign-in limit; two throw-away centers)
node plan-limits.mjs                      # plans: Basic center → plan card with usage + included abilities → gated export explains itself → platform upgrade opens it (10 checks; throw-away center)
node plans-admin.mjs                      # plans from the admin side: platform adds/edits a plan → owner sees the plan card + chooses who is told → staff sees nothing and a neutral message at a limit → limit raised from the admin side (24 checks; needs docker for the invite code)
node schedule.mjs                         # M4 scheduling: weekly class from the Batches page → generate (twice) → calendar week/month/filter → double booking refused → move / substitute / cancel / complete → a student's portal shows the class → the emails Notify would send for the move / cancel / substitute / announcement (33 checks; needs docker for the invite code)
node attendance.mjs                       # M4 attendance: QR card scan (present / already marked / unknown card) → attendance sheet in the Schedule panel → locked old class + correction approved → report, CSV, ID card, teacher day sheet → absence emails → the student's portal shows percentage and history (needs docker for the invite code and emails)
node inbox.mjs                           # M5 bell: cancelled class → student inbox message, badge, mark all read, admin bell
node audit.mjs                           # M5 audit log: lines for approvals / settings / exports / roles / sign-ins (from Auth), names, filter, details, CSV
node announce.mjs                        # M5 announcements: batch announcement → student's bell, history, audit, announcements-off setting
node deliveries.mjs                      # M5 delivery log: attempts after an announcement + cancelled class, masking, counts, filters
node templates.mjs                       # M5 templates: edit wording + placeholders, preview, bell + delivery log use it, reset
node scan-load.mjs                       # M4 load test: 500 students scan their cards in one class (API only; raise RATE_LIMIT_GENERAL for setup, see the file header)
./cleanup.sh                              # remove the throw-away data the tests leave in the dev databases
```

Notes
- Demo owner `01700000001` / `Demo12345` (needs `SEED_DEMO_DATA=true`, the dev default). `admin-center.mjs` resets the demo center's branches + multi-branch flag first so it can be re-run.
- **Wait ~60 s between runs.** The gateway allows 10 `/auth/login` and 10 `/auth/refresh` calls per minute per IP, and every full page load refreshes the session.
- The tests create throw-away roles/invitees/centers in the dev database ("E2E Viewer …", "E2E Hire …", "Wizard Tutor …"); remove them with SQL if you care (the API cannot delete users).
- **Wiring the stand-ins** (docker override files, not committed): Core → `CLOUDINARY_CLOUD_NAME=democloud CLOUDINARY_API_KEY=KEY123 CLOUDINARY_API_SECRET=SECRET456 CLOUDINARY_API_BASE=http://host.docker.internal:9099 CLOUDINARY_BROWSER_API_BASE=http://localhost:9099 CLOUDINARY_DELIVERY_BASE=http://localhost:9099/res`; Notify → `EMAILJS_SERVICE_ID=svc EMAILJS_TEMPLATE_ID=tpl EMAILJS_PUBLIC_KEY=pub EMAILJS_PRIVATE_KEY=priv EMAILJS_API_URL=http://host.docker.internal:9098/api/v1.0/email/send` plus `extra_hosts: ["host.docker.internal:host-gateway"]`. Then `docker compose -f docker-compose.yml -f <override>.yml --profile app up -d app` in each service.
- `plans-lifecycle.mjs` registers a throw-away center and edits its plan end by API; it needs the platform admin (`admin@smartcoaching.local` / `Admin12345`, dev seed) and takes ~2 minutes because it waits for the real end moment.

**Dummy data for development:** `node scripts/seed-demo.mjs` (five centers on different plans + people for the demo center; idempotent). Not part of the tests; `cleanup.sh` does not remove it.
