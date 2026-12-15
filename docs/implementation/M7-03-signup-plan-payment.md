# M7-03 Paying for the plan while signing up (SSLCommerz)

A new center that picks a paid plan now pays on SSLCommerz (the platform's own account) as part of sign-up.

## Flow
1. Sign-up form → `POST /tenants/register`. A paid plan creates the center **pending** with `signup_payment_due = true` and returns `payment.redirect_url`; the web app sends the browser there. (A free plan, or an account that is not set up, behaves as before.)
2. The person pays on SSLCommerz. SSLCommerz sends the browser to our callback (success / fail / cancel) and calls the IPN: `/api/v1/plan/payments/callback/{tenant}/{kind}` through the gateway. Nothing posted is believed: core asks SSLCommerz (validation + transaction query), checks the amount and currency and the risk level.
3. Confirmed → the plan starts that day (`plan_started_at`, `plan_expires_at` = now + period), `signup_payment_due` is cleared and the center is approved (automatic when `TENANT_AUTO_APPROVE=true`, otherwise it waits for the team). Platform approval of an unpaid center is refused (`SIGNUP_PAYMENT_PENDING`).
4. The browser lands on the website page `/register/payment` (paid / still checking / failed / cancelled, with the center code and payment reference). Failed or cancelled → "Pay now" (`POST /tenants/{id}/signup-payment`) closes the unfinished try and opens a fresh page.
5. A payment nobody told us about (closed browser) is found by the existing hourly check.

## What is stored (table `plan_payments`, migration 0017)
Our transaction id (`reference`), purpose (signup / renewal / change), amount, mode (sandbox/live), SSLCommerz session key, validation id (`val_id`), the bank's transaction id, gateway status, card type / brand / issuer / issuer country, amount we receive after the fee (`store_amount`), currency, risk level, the gateway's date, payer name / phone / email, the last callback posted (card number removed), the full validation answer (`validation`, card number removed), `paid_at`.

## Credentials
`services/core/.env`: `PLATFORM_SSLCZ_STORE_ID`, `PLATFORM_SSLCZ_STORE_PASSWORD`, `PLATFORM_SSLCZ_MODE` (sandbox until the live store is given), `PUBLIC_API_URL` (the callback base: must be reachable by SSLCommerz for the IPN), `WEB_APP_URL`. The tests blank these so they never reach the real sandbox.

## Not yet
Abandoned (never paid) sign-ups stay pending and keep their center code; no clean-up job. A center that signed up and was suspended cannot yet pay from a public link.

API doc, feature list updated. Code: `plan-online.service.ts` (`startSignup`, `retrySignup`, `begin`, `activate`, `returnUrl`), `tenant.service.ts` (`register`), `tenant.controller.ts`; web: `register-form.tsx`, `app/register/payment`, `signup-payment.tsx`; tests: `test/plan-online.test.ts`.
