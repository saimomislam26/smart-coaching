# Project rules (Smart Coaching)

## API docs must stay in sync (standing rule from the owner)
Whenever an endpoint is **added, changed or removed** (any service, anything reachable through the gateway):
1. Edit `docs/api/endpoints.mjs` (method, path, auth/permission, body, response, errors).
2. Run `node scripts/gen-api-docs.mjs` — regenerates `docs/api/API.md` and the Postman collection/environment.
3. Mention the API doc update in the task's `docs/implementation/*.md` note.
Format stays simple: method, URL, body, response, curl. Never hand-edit the generated files.

## Feature list must stay in sync (standing rule from the owner)
`docs/FEATURES.md` is the plain-language list of what the product can do **today**, grouped by user type
(visitor, everyone, student, teacher, guardian, center owner/staff, platform team, behind-the-scenes).
Whenever a feature is **added, changed or removed** (backend, UI or both):
1. Update the matching user-type section in `docs/FEATURES.md` — one simple line per feature.
2. Use the legend honestly: ✅ usable on screen, 🔌 API only (no screen yet), 🔜 planned. Flip 🔌 → ✅ when its screen ships; move 🔜 → ✅/🔌 when built.
3. Refresh the "Last updated" line. Keep it plain — no technical jargon, no endpoint details (those live in `docs/api/`).

## No browser dialogs (standing rule from the owner)
Never use `window.confirm`, `window.prompt` or `window.alert` (or the bare `confirm` / `prompt` / `alert`) in any frontend. Always use the app's own themed modal:
`confirmAction(message, { confirm, danger })` or `ask({ title, fields })` from `components/ui/dialog.tsx` (`<DialogHost />` sits in the root layout).
The website / portal has no dialog yet: when it needs one, copy the same component there.

## Workflow
- Tick `[x]` in `docs/06-PHASE1-TASK-PLAN.md` when a task is done, and add a short note in `docs/implementation/` (+ index in its README).
- Every service is independent (own folder, deps, DB, Redis, logs); inter-service calls use signed internal APIs/events.
- Run everything with `scripts/up.sh` (Docker). Logs: 10-minute files under each service's `logs/`.
