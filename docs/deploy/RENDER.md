# Deploying the five services on Render (free) — step by step

Databases live on **Neon**, Redis on **Upstash**, the two websites on **Netlify** (see the last section).
Every value in `<ANGLE_BRACKETS>` is something you fill in. Secrets are **not** in this file: they are in your private
`prod-secrets.env` (generated separately, never committed). Where a table says *from prod-secrets.env*, copy that exact line.

---

## 0. Before you start

| Need | Where it comes from |
|---|---|
| Code on GitHub, branch `staging` | `git push origin staging` (done) |
| 4 Neon databases + 4 app roles (`auth_app`, `core_app`, `billing_app`, `notify_app`) | Neon setup guide |
| One Upstash Redis URL (`rediss://…`) | upstash.com → Create database → copy the `rediss://` URL |
| `prod-secrets.env` | generated secrets + `INTERNAL_KEYS` / `EVENT_SUBSCRIPTIONS` blocks |
| Cloudinary / SSLCommerz / EmailJS keys | optional; leave blank to skip that feature |

## 1. Pick the service names first (so the URLs are known in advance)

Render gives each service `https://<service-name>.onrender.com`. If you name them exactly as below, you can fill every URL
up front instead of deploying twice. (If a name is already taken Render adds a suffix — then use the URL it shows you.)

| Service | Render name | URL used below |
|---|---|---|
| Auth | `sc-auth` | `https://sc-auth.onrender.com` |
| Core | `sc-core` | `https://sc-core.onrender.com` |
| Billing | `sc-billing` | `https://sc-billing.onrender.com` |
| Notify | `sc-notify` | `https://sc-notify.onrender.com` |
| Gateway | `sc-gateway` | `https://sc-gateway.onrender.com` |

Replace `<AUTH_URL>`, `<CORE_URL>`, `<BILLING_URL>`, `<NOTIFY_URL>` in `prod-secrets.env` with those (no trailing slash).

## 2. Create each service (same steps, five times)

1. Render dashboard → **New +** → **Web Service**.
2. Connect GitHub → pick `smart-coaching` → **Connect**.
3. Fill the form:

| Field | Value |
|---|---|
| Name | from the table above (e.g. `sc-auth`) |
| Region | Singapore (closest to Bangladesh; use the same for all five) |
| Branch | `staging` |
| Root Directory | `services/auth` (then `services/core`, `services/billing`, `services/notify`, `services/gateway`) |
| Runtime / Language | **Docker** (it finds the `Dockerfile` in the root directory) |
| Instance Type | **Free** |

4. Open **Advanced**:
   - **Health Check Path** → `/health`
   - **Auto-Deploy** → On Commit (optional: set a *Build Filter* to the service folder so docs changes don't redeploy it).
5. Scroll to **Environment Variables** → **Add from .env** (paste a block) or add rows one by one — use the tables below.
6. **Create Web Service**. The first build takes ~3–6 minutes. Watch **Logs** for:
   - `migrations.applied` and `database ready` → the database tables were created
   - the service listening on its port (Render sets `PORT` itself; do **not** set a port variable)

> Create them in this order: **auth → core → billing → notify → gateway**. They can be created before the others are up
> (calls between them just retry), but this order gives the cleanest logs.

## 3. Environment variables per service

Legend: **S** = copy from `prod-secrets.env` · **N** = Neon string · **U** = Upstash string.

### 3.1 Auth (`sc-auth`)

| Variable | Value |
|---|---|
| `DATABASE_URL` | **N** `postgres://auth_app:<PASSWORD1>@<NEON_HOST>/auth?sslmode=require` (direct host, no `-pooler`) |
| `REDIS_URL` | **U** `rediss://…` |
| `INTERNAL_KEYS` | **S** (AUTH block) |
| `EVENT_SUBSCRIPTIONS` | **S** (AUTH block) |
| `CORE_URL` | `https://sc-core.onrender.com` |
| `CORE_INTERNAL_SECRET` | **S** (AUTH block) |
| `JWT_PRIVATE_KEY_PEM` | **S** (AUTH block, one line with `\n` escapes) |
| `SEED_PLATFORM_ADMIN_EMAIL` | `<your admin email>` |
| `SEED_PLATFORM_ADMIN_PASSWORD` | `<a strong password>` |
| `SEED_DEMO_DATA` | `true` for a client demo, otherwise leave out (must match Core) |
| `COOKIE_SAMESITE` | `none` (**required** when the websites are on netlify.app/vercel.app and the API on onrender.com, otherwise login bounces back to the login page with "Missing refresh token") |
| `LOG_LEVEL` | `info` |

### 3.2 Core (`sc-core`)

| Variable | Value |
|---|---|
| `DATABASE_URL` | **N** `postgres://core_app:<PASSWORD2>@<NEON_HOST>/core?sslmode=require` |
| `REDIS_URL` | **U** |
| `INTERNAL_KEYS` | **S** (CORE block) |
| `EVENT_SUBSCRIPTIONS` | **S** (CORE block) |
| `AUTH_URL` | `https://sc-auth.onrender.com` |
| `AUTH_INTERNAL_SECRET` | **S** (CORE block) |
| `PUBLIC_API_URL` | `https://sc-gateway.onrender.com/api/v1` |
| `ADMIN_APP_URL` | `https://<admin-site>.netlify.app` (fill after step 5; redeploy Core once) |
| `WEB_APP_URL` | `https://<web-site>.netlify.app` (same) |
| `TENANT_AUTO_APPROVE` | `false` (platform team approves new centers) or `true` to skip approval in a demo |
| `SEED_DEMO_DATA` | same value as Auth |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | optional (logo/photo uploads) |
| `CLOUDINARY_FOLDER` | `smart-coaching` |
| `PLATFORM_SSLCZ_STORE_ID`, `PLATFORM_SSLCZ_STORE_PASSWORD` | optional (plan payments) |
| `PLATFORM_SSLCZ_MODE` | `sandbox` |
| `LOG_LEVEL` | `info` |

### 3.3 Billing (`sc-billing`)

| Variable | Value |
|---|---|
| `DATABASE_URL` | **N** `postgres://billing_app:<PASSWORD3>@<NEON_HOST>/billing?sslmode=require` |
| `REDIS_URL` | **U** |
| `INTERNAL_KEYS` | **S** (BILLING block) |
| `EVENT_SUBSCRIPTIONS` | **S** (BILLING block) |
| `AUTH_URL` | `https://sc-auth.onrender.com` |
| `BILLING_SECRET_KEY` | **S** (BILLING block) |
| `PUBLIC_API_URL` | `https://sc-gateway.onrender.com/api/v1` |
| `WEB_APP_URL` | `https://<web-site>.netlify.app` |
| `LOG_LEVEL` | `info` |

### 3.4 Notify (`sc-notify`)

| Variable | Value |
|---|---|
| `DATABASE_URL` | **N** `postgres://notify_app:<PASSWORD4>@<NEON_HOST>/notify?sslmode=require` |
| `REDIS_URL` | **U** |
| `INTERNAL_KEYS` | **S** (NOTIFY block) |
| `EVENT_SUBSCRIPTIONS` | `[]` |
| `AUTH_URL` | `https://sc-auth.onrender.com` |
| `AUTH_INTERNAL_SECRET` | **S** (NOTIFY block) |
| `WEB_APP_URL` | `https://<web-site>.netlify.app` |
| `ADMIN_PANEL_URL` | `https://<admin-site>.netlify.app` |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY` | from emailjs.com (without them emails are only logged, not sent) |
| `SKIP_RESERVED_EMAIL` | `true` |
| `LOG_LEVEL` | `info` |

### 3.5 Gateway (`sc-gateway`) — the only public entry point

| Variable | Value |
|---|---|
| `REDIS_URL` | **U** |
| `AUTH_URL` | `https://sc-auth.onrender.com` |
| `CORE_URL` | `https://sc-core.onrender.com` |
| `BILLING_URL` | `https://sc-billing.onrender.com` |
| `NOTIFY_URL` | `https://sc-notify.onrender.com` |
| `CORS_ORIGINS` | `https://<admin-site>.netlify.app,https://<web-site>.netlify.app` (**required**, or the browser blocks every call) |
| `LOG_LEVEL` | `info` |

## 4. Check it works

| Check | Expected |
|---|---|
| `https://sc-auth.onrender.com/health` (and core, billing, notify, gateway) | `{"status":"ok",…}` |
| `https://sc-gateway.onrender.com/ready` | HTTP 200 (a `503 not_ready` lists which check failed) |
| Neon → Tables | tables exist in all four databases |
| Auth logs | `platform_admin.created` on first boot |

First request after idle takes up to ~1 min (free instances sleep after 15 min).

## 5. Netlify (the two websites)

New site → Import from Git → `smart-coaching`, branch `staging`.

| Site | Base directory | Environment variables |
|---|---|---|
| Admin panel | `frontends/admin-panel` | `NEXT_PUBLIC_API_BASE_URL=https://sc-gateway.onrender.com` |
| Web app | `frontends/web-app` | `NEXT_PUBLIC_API_BASE_URL=https://sc-gateway.onrender.com` and `NEXT_PUBLIC_ADMIN_URL=https://<admin-site>.netlify.app` |

`NEXT_PUBLIC_*` are baked in at build time: change one → **Deploy → Trigger deploy**.
After both sites have URLs: put them into Render (`CORS_ORIGINS` on the gateway, `ADMIN_APP_URL` / `WEB_APP_URL` / `ADMIN_PANEL_URL`
on Core, Billing, Notify) and let those services redeploy.

## 6. First login

1. Open the **admin site** → `/login` → sign in with `SEED_PLATFORM_ADMIN_EMAIL` / `…_PASSWORD`.
2. Register a center on the web app, approve it from the platform pages, sign in as its owner.
3. If you set `SEED_DEMO_DATA=true`: owner `01800000001` / `Demo12345`, center code `smart-demo`. **Turn it off after the demo.**

## 7. Free-tier behaviour to know

- Render free = ~750 instance-hours a month for the whole account. Five always-on services need ~3,600, so they **must** sleep
  when idle. Open the five `/health` URLs a few minutes before a demo to wake them.
- Neon free compute sleeps after ~5 minutes; the first query is a little slower.
- Logs are not kept between deploys — use Render's **Logs** tab.
- Service calls between Render services go over public URLs (the free plan has no private network); they are signed with the
  secrets above.

## 8. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Deploy fails, log says `DATABASE_URL` missing/refused | wrong string, or the `-pooler` host; use the direct host with `?sslmode=require` |
| `permission denied for schema public` | the `GRANT ALL ON SCHEMA public TO <role>` step was skipped in that database |
| Browser: network/CORS error on login | gateway `CORS_ORIGINS` missing or has a trailing slash |
| `401` between services in logs | a secret differs between the two ends (compare `INTERNAL_KEYS` with the other side's secret) |
| Center names/logos missing, guardian invites don't arrive | `AUTH_URL` / `CORE_URL` wrong, or the target service is asleep |
| Emails not arriving | EmailJS keys missing (they are only written to the log) |
| Netlify pages call `localhost` | `NEXT_PUBLIC_API_BASE_URL` not set before the build; set it and redeploy |
