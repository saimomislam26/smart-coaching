# M9-09 — Platform dashboard split into pages

**Why:** the platform owner's home page held every chart and list. Now **Overview** shows only the basics and each topic has its own sidebar page.

**Pages (admin panel, `/platform/...`)**
- **Overview** — revenue (30 days), MRR, paying / trial / total centers, three "needs attention" counters (waiting for approval, ending in 7 days, lapsed), waiting-for-approval list, revenue and centers-over-time charts, links to the pages below.
- **Revenue** and **Growth & mix** — the previous charts, grouped by topic, with the months filter.
- **Usage** — platform usage tiles + a paged table per center (search, plan, status).
- **Renewals** — tabs: ends in 7 / 30 / 60 / 90 days, in grace period, lapsed (counts on the tabs), search + plan filter, paged.
- **Payments** — filters for outcome, purpose, plan, center name and dates; totals of the filtered rows; paged.
- Sidebar now has Main / Insights / Platform groups. Everything works in English and Bangla.

**API (new, `platform.tenant.read`):** `GET /platform/payments`, `GET /platform/renewals`, `GET /platform/usage` — all paged. Documented in `docs/api/endpoints.mjs` and regenerated (`node scripts/gen-api-docs.mjs`). No migration.

**Tests:** core `platform.test.ts` covers filters, paging and the platform-only guard for the three lists.
