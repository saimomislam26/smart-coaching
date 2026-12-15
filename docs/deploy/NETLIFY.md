# Deploying the two websites on Netlify (free) — step by step

Do this **after** the five Render services exist (you need the gateway URL).
Two Netlify sites from the same GitHub repo: the **admin panel** (center owners, staff, platform team) and the **web app**
(public website + student / teacher / guardian portals).

## 1. Admin panel site

1. Netlify → **Add new site** → **Import an existing project** → **GitHub** → pick `smart-coaching`.
2. Settings:

| Field | Value |
|---|---|
| Branch to deploy | `staging` |
| Base directory | `frontends/admin-panel` |
| Build command | `pnpm build` (or the suggested `next build`) |
| Publish directory | leave empty (Netlify's Next.js support sets it) |

3. **Add environment variables**:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `https://sc-gateway.onrender.com` (no trailing slash, no `/api/v1`) |
| `NODE_VERSION` | `22` |

4. **Deploy**. Note the URL (e.g. `https://sc-admin.netlify.app`). Rename under *Site configuration → Change site name* if you like.

## 2. Web app site

Same steps, with Base directory `frontends/web-app` and:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `https://sc-gateway.onrender.com` |
| `NEXT_PUBLIC_ADMIN_URL` | the admin site URL from step 1 (no trailing slash) — used by the "Center login" links |
| `NODE_VERSION` | `22` |

## 3. Tell Render the Netlify URLs (then let those services redeploy)

| Render service | Variable | Value |
|---|---|---|
| gateway | `CORS_ORIGINS` | `https://<admin-site>.netlify.app,https://<web-site>.netlify.app` (comma, no spaces, no trailing slash) — **required** |
| core | `ADMIN_APP_URL` | admin site URL |
| core | `WEB_APP_URL` | web site URL |
| billing | `WEB_APP_URL` | web site URL |
| notify | `WEB_APP_URL` / `ADMIN_PANEL_URL` | web site URL / admin site URL |

## 4. Check

1. Admin site → `/login` → sign in with the platform admin from `SEED_PLATFORM_ADMIN_*`.
2. Web app → home page pricing section shows the plans (empty = gateway asleep or wrong `NEXT_PUBLIC_API_BASE_URL`).
3. Web app → `/register` creates a center; approve it from the admin site's platform pages.

## 5. Good to know

- `NEXT_PUBLIC_*` values are baked in at build time. After changing one: **Deploys → Trigger deploy → Clear cache and deploy site**.
- Every push to `staging` redeploys both sites.
- The admin panel can be installed to a phone home screen (Netlify serves HTTPS, and the service worker registers in production builds).
- First request after Render has been idle can take ~1 minute while the free services wake up.

## 6. Troubleshooting

| Symptom | Cause |
|---|---|
| Login works, then bounces to the login page; refresh returns "Missing refresh token" | auth `COOKIE_SAMESITE=none` not set (cross-site cookie dropped); also needs HTTPS and a browser that allows cross-site cookies |
| Login says network error / CORS in the browser console | gateway `CORS_ORIGINS` missing or has a trailing slash |
| Pages call `localhost` | `NEXT_PUBLIC_API_BASE_URL` / `NEXT_PUBLIC_ADMIN_URL` not set before the build — set it and redeploy with cleared cache |
| Build fails | open the deploy log; the first error line is usually a missing variable or a Node version (set `NODE_VERSION=22`) |
| "Center login" goes to localhost | `NEXT_PUBLIC_ADMIN_URL` not set on the web app site |
