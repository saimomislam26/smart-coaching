# M0-05 — Frontend Projects (task 0.13)

## What exists
Two independent web projects (like the services: own folder, dependencies, lockfile, `.env`, Dockerfile):

| Project | Port | Pages now |
|---|---|---|
| `frontends/admin-panel` | 3100 | `/` (choose area), `/center`, `/platform` |
| `frontends/web-app` | 3200 | `/` (choose portal), `/student`, `/teacher`, `/guardian` |

Stack: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4. `output: 'standalone'` for small Docker images.

## How it was built
Created `package.json`, `tsconfig.json`, `next.config.ts`, PostCSS/Tailwind config, `app/layout.tsx` and placeholder pages by hand (no generator), then installed with pnpm. The web-app was copied from the admin-panel and changed (name, port, pages) — they share **no code at runtime**.

## Configuration
`NEXT_PUBLIC_API_BASE_URL=http://localhost:4100` — everything goes through the gateway (never directly to a service).

## Try it
```bash
cd frontends/admin-panel && pnpm install && pnpm dev   # http://localhost:3100
cd frontends/web-app && pnpm install && pnpm dev       # http://localhost:3200
```
Verified: both `pnpm build` cleanly, `pnpm start` serves pages with HTTP 200, admin-panel typechecks.

## Good to know
- Center and platform areas live in the same admin-panel project but will use different login realms/permissions; split later if needed.
- Bangla/English (next-intl), design tokens and base components are task 0.12; each project will keep its own copy.
- Docker image build for the frontends has not been run yet.
