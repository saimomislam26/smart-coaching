# M7-01 — Online payment with the center's own SSLCommerz account

Date: 2026-12-08 · Plan tasks: 7.2 done; 7.1, 7.3–7.5 partly

> **2026-12-09: hidden in the screens for now.** The admin tab is left out of `TABS` in `components/center/billing.tsx` and the portal button is behind `SHOW_ONLINE = false` in `components/fees-panel.tsx`. The API and the code stay; flip both to show it again.

## What it does
A center enters its **own** SSLCommerz Store ID and password (Admin → Invoices & payments → Online payment). The connection is tested at
once; only a passing account can be switched on. Students and guardians then see **Pay online** on their fees. The money goes straight to
the center; the platform never holds it.

## How it works
- `PaymentGateway` factory (`services/billing/src/payments/`): a new provider is one adapter file that registers itself.
- Store password: AES-256-GCM, key from `BILLING_SECRET_KEY`, bound to the center. Never returned by the API.
- Paying: amount worked out on the server → payment `initiated` → SSLCommerz page → back to our public callback → billing asks
  SSLCommerz's server → only then `completed`, with ledger entry and receipt.
- Waits for a person (`pending_verification` with a note): marked risky, amount differs, or the invoice no longer has that much open.
- Never heard back (closed browser, no IPN): the hourly job asks SSLCommerz, for 2 days.
- An online payment cannot be "entered by mistake". Return the money in the SSLCommerz panel, then record a refund here.

## Settings (billing)
| Variable | Meaning |
|---|---|
| `BILLING_SECRET_KEY` | at least 16 characters; **keep it** — if it changes, every center must enter its password again |
| `PUBLIC_API_URL` | the gateway address SSLCommerz can reach (needed for IPN) |
| `WEB_APP_URL` | where the browser returns |
| `SSLCZ_SANDBOX_URL`, `SSLCZ_LIVE_URL` | only to point at a stand-in for tests; leave empty |

## Data sent to SSLCommerz
Amount, invoice number, student name and the guardian's (or student's) phone. Email and address are fixed placeholders.

## Tested
- Billing tests 126/126 (`test/online.test.ts` uses a fake SSLCommerz); gateway 38/38.
- Browser: `scripts/e2e/online.mjs` 18/18 with a stand-in SSLCommerz; `billing.mjs` 35/35.
- Real sandbox with the public sample store: connection test, wrong password, opening a payment page, status of an unused page.
  This found that an unused page is reported as `PROCESSING`; only FAILED / CANCELLED / UNATTEMPTED / EXPIRED now count as failed.
- **Not tested:** a completed payment on the real SSLCommerz page, a real IPN (needs a public address), and a live account.

## API docs
Group 13 added to `docs/api/endpoints.mjs`; `me/fees`, payment reverse and jobs run updated. Regenerated.

## Also fixed
The message templates screen wiped its "Saved" / "reset" message as soon as the list reloaded.
