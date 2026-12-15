# M8-04 Dashboard in one call (BFF)

- Gateway `GET /api/v1/dashboard`: verifies the token, then asks core (counts of active students, teachers, open batches, admissions waiting; today's classes) and billing (this month's money) **in parallel**, each with `DASHBOARD_TIMEOUT_MS` (default 4000). The token is passed on, so every service still applies its own permission and branch rules.
- A slow or failed part is `null` and named in `partial`; a part the person may not read (403) is `null` and not counted as a failure; the response is 200 either way. The admin home calls this once (it used six calls) and shows a short notice when `partial` is not empty.
- Test (gateway, 39/39): needs a token; fans out to 5 core + 1 billing calls with the caller's token; with billing down returns 200, `money: null`, `partial: ['money']`. The existing "upstream down" test now restores the core address.
- 8.1 (speed target with 20,000 students) is measured with the load tests (9.3); the counts use indexed list queries.
- API docs updated (283 → 284 endpoints).
