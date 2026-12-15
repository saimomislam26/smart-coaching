# M7-02 — A center pays its plan to the platform on SSLCommerz

Date: 2026-12-09

Student / guardian online payment stays hidden (see M7-01). SSLCommerz is now used for the other direction: **a center paying the platform** for its plan, with the **platform's own** account.

## What it does
- Plan panel on the center Overview: **Renew for 30 days · ৳price** (marked "test" in sandbox), then the SSLCommerz page, then back with a message (paid / failed / cancelled / being confirmed). Payment history is listed under "Included in your plan".
- Money counts only when SSLCommerz's own server confirms the right amount in BDT. A wrong amount or a risky payment waits as `needs_check` for the platform team and changes nothing.
- A confirmed payment extends the plan by one period from the end of what is left (or from now if it already ended), and reactivates a center suspended because its plan ended. A repeated notification changes nothing.
- Never heard back (closed browser, no notification): the hourly job asks SSLCommerz for payments between 5 minutes and 2 days old.

## Settings (core)
| Variable | Meaning |
|---|---|
| `PLATFORM_SSLCZ_STORE_ID`, `PLATFORM_SSLCZ_STORE_PASSWORD` | the platform's own SSLCommerz store; empty = the button does not appear |
| `PLATFORM_SSLCZ_MODE` | `sandbox` (default) or `live` |
| `PUBLIC_API_URL` | the gateway address SSLCommerz can reach (public for the server notification) |
| `ADMIN_APP_URL` | where the browser returns |

## Data
Migration `0016_plan_online_payment.sql`: `plan_payments` gains open states (initiated, cancelled, needs_check), mode, validation, note, payer; platform jobs may read it across centers.

## Tested
- Core tests 281/281 (new `plan-online.test.ts`: price from the plan, browser claim not believed, cancel then real confirm, wrong amount, reactivation, hourly check, other center cannot settle; the isolation suite knows the new routes). Gateway 38/38.
- Browser `scripts/e2e/plan-pay.mjs` 8/8 with a stand-in SSLCommerz.
- Not yet tried on a real SSLCommerz page (needs your sandbox store) or with a real server notification (needs a public address).

## Not done
- **Sign-up of a paid plan is still the dummy "always succeeds" charge.** With a real account it should create the center unpaid and send the owner to pay before it counts.
- A center whose plan already ended is suspended and cannot sign in, so it cannot reach the button. Platform team can still extend by hand; a public "pay and reactivate" link would close this.
- Changing to a different plan by paying (upgrade) is possible by API (`plan_code`) but has no screen.

## API docs
Group 14 added to `docs/api/endpoints.mjs`; regenerated.
