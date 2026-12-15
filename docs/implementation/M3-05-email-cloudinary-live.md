# M3-05 — Cloudinary and EmailJS switched on; email-first delivery

## What changed
- **Credentials** are set in `services/core/.env` (Cloudinary) and `services/notify/.env` (EmailJS) — both files are git-ignored; `.env.example` keeps them empty. Core logs `storage.ready kind=cloudinary` at start; Notify uses the real `EmailJsSender`.
- **Verified live (Cloudinary):** signed upload → Cloudinary accepts → the API verifies size/type → image is served → shown as the center logo → deleted (also from Cloudinary) → no longer served. (EmailJS has no ping; the sender is covered by the Notify tests against a fake EmailJS server — the first real mail goes out when someone registers or is invited with a real email.)
- **Email-first (SMS comes in MVP 2, see `docs/08-MVP2-BACKLOG.md`):** the registration wizard now requires a valid email; the guardian forms take an email; the guardian/teacher **Invite** buttons appear only when the person has an email (otherwise "add an email to invite"). The API stays permissive (phone-only still works for tests and API clients; those codes are only logged).
- **No real mail to fake addresses:** with `SKIP_RESERVED_EMAIL=true` (set in the dev `.env`) Notify does not send through EmailJS to reserved addresses (`example.com/org/net`, `*.test`, `*.invalid`, `*.localhost`); it logs `email.skipped_reserved_address` (with the code when `MOCK_SMS_LOG_BODY=true`). The e2e scripts use `@example.test` addresses, so running them never uses EmailJS quota. Off by default in code (the Notify unit tests send to `.test` addresses through a fake server).

## Tests
Notify 61 (2 new: reserved-address detection and the opt-in guard). Browser: `register-wizard.mjs` 22 (missing email is stopped), `people.mjs` 45 (invites need an email), `logins.mjs --ui` 29 (codes read from the Notify log for reserved addresses).
