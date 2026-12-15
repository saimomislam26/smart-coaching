# M9-10 — Richer landing page

Website `/` (frontends/web-app) now has: a drawn sample-dashboard preview in the hero (labelled "Sample data"), a highlights strip, a role showcase (owner / teacher / student / guardian tabs), nine more feature details, **live pricing** (client-side `GET /plans`, so it always matches the platform's catalog; a plan button opens `/register?plan=<code>`, which pre-selects the plan in the sign-up wizard), an FAQ, and Pricing / FAQ links in the header.

Copy lives in `lib/landing.ts` (English + Bangla). It only claims what exists today: online payment through SSLCommerz is described as "coming next" because the screens are still hidden.

No API or database change. Checked in the browser on desktop, phone width (no sideways scroll) and Bangla.
