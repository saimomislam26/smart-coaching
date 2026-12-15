# Microservices Architecture — High-Level Plan

Status: Draft v1 · Date: 2026-11-04
Companion doc: `01-PROJECT-PLAN.md`

---

## 1. Recommendation in One Paragraph

Target **~14 services** (12 domain + gateway + AI), but **do not deploy them all at once**. Build Phase 1 as **4 deployables** — API Gateway, Core service (a modular monolith containing several domains), Notification worker, and Payment service — with strict internal module boundaries so domains can be peeled out into their own services when scale or team size justifies it. Payments and notifications are separated early because they have different security, failure and scaling profiles. Everything talks via REST/gRPC for queries and RabbitMQ events for side effects.

> Honest trade-off: 14 services from day 1 means distributed transactions, 14 pipelines, and contract versioning for a team that hasn't found product-market fit. The hybrid path gets you microservice benefits where they matter, without the tax everywhere.

---

## 2. Service Catalog (Target State)

| # | Service | Responsibility | Owns data | Framework | Phase to extract |
|---|---------|----------------|-----------|-----------|------------------|
| 1 | **API Gateway / BFF** | Routing, JWT validation, rate limiting, tenant resolution, request aggregation for web/mobile | – | **Kong / Traefik** (edge) + **NestJS BFF** for aggregation | P1 |
| 2 | **Identity & Access** | Login, sessions, 2FA, RBAC, custom roles, permissions, login history | users, roles, permissions, sessions | **NestJS** (+ optional Keycloak) | P1 |
| 3 | **Tenant & Config** | Tenants, branches, business profile, settings, feature flags, plan entitlements cache | tenants, branches, settings | **NestJS** | P1 |
| 4 | **Academic** | Levels, classes, subjects, groups, batches, courses, chapters, topics, classrooms | academic structure | **NestJS** | P1 (in Core) |
| 5 | **People** (Student + Teacher + Guardian) | Profiles, enrollments, teacher assignments, guardian links, teacher compensation | students, teachers, enrollments | **NestJS** | P1 (in Core) |
| 6 | **Scheduling & Attendance** | Schedules, sessions, conflict detection, substitutes, attendance, QR | schedules, sessions, attendance | **NestJS** (Go later if QR scan load demands) | P1 (in Core), split in P3 |
| 7 | **Billing & Payments** | Fee plans, rule engine, invoices, ledger, payments, refunds, gateways, reconciliation | fee_plans, invoices, ledger, payments | **NestJS** (strict, heavily tested) | **P1 (separate)** |
| 8 | **Assessment** | Exams, marks, grading, GPA, merit lists, report cards, question banks, online exams | exams, results | **NestJS** | P2 |
| 9 | **Learning** (Assignments + Materials + LMS) | Assignments, submissions, materials, versions, recorded lessons, progress | assignments, materials | **NestJS** | P2 |
| 10 | **Communication** (Notifications + Messaging + Feedback + Forum) | Multi-channel notifications, chat/DM, announcements, feedback, forum | messages, notifications, forum | **NestJS** + WebSocket (Socket.IO); notification workers | **Notification worker P1**, rest P2/P3 |
| 11 | **Accounting** | Expenses, vouchers, cashbook, financial reports | expenses, vouchers | **NestJS** | P3 |
| 12 | **Subscription (SaaS Billing)** | Plans, platform subscriptions, usage metering, platform invoices | plans, subscriptions | **NestJS** | P4 |
| 13 | **Growth & Public** | Public profile, course catalog, online admission, leads, referrals, coupons | leads, public_profiles | **NestJS** (+ Next.js SSR for public pages) | P4 |
| 14 | **Analytics & Reporting** | Read models, dashboards, BI, exports, Bangla PDF generation | read-optimized store | **FastAPI** (Python) + SQL/ClickHouse/materialized views | P1 basic (queries), P3 dedicated |
| 15 | **AI Service** | Quiz/question generation, recommendations, Q&A, evaluation assistance | embeddings, AI jobs | **FastAPI** (Python) | P4 |
| 16 | **File & Media** | Upload, signed URLs, virus scan, thumbnails, video via provider | file metadata | **NestJS** + S3-compatible storage | P2 |
| 17 | **Audit** | Immutable audit log (consumer of events) | audit_logs | **NestJS** (or lightweight Go consumer) | P1 |

(17 rows; services 4–6 and 8–9 can merge in fewer deployables. Actual count at maturity: 12–17 depending on how far you split.)

---

## 3. Architecture Diagram (High Level)

```
        ┌──────────┐  ┌──────────┐  ┌───────────┐  ┌────────────┐
        │ Web (Next│  │ Mobile   │  │ Guardian  │  │ Public site│
        │  .js)    │  │(Flutter) │  │ portal    │  │ (Next SSR) │
        └────┬─────┘  └────┬─────┘  └─────┬─────┘  └──────┬─────┘
             └─────────────┴───────┬──────┴───────────────┘
                                   │ HTTPS
                       ┌───────────▼────────────┐
                       │ CDN / WAF (Cloudflare) │
                       └───────────┬────────────┘
                       ┌───────────▼────────────┐
                       │  API Gateway (Kong)    │  JWT verify, rate limit,
                       │  + BFF (NestJS)        │  tenant resolve, routing
                       └───┬───────┬────────┬───┘
        REST/gRPC          │       │        │
   ┌───────────────┬───────┴──┬────┴───┬────┴──────┬──────────────┐
   ▼               ▼          ▼        ▼           ▼              ▼
┌────────┐  ┌───────────┐ ┌───────┐ ┌────────┐ ┌─────────┐  ┌──────────┐
│Identity│  │Tenant &   │ │ CORE  │ │Billing │ │Assess-  │  │Analytics │
│& Access│  │Config     │ │(Acad, │ │& Pay-  │ │ment /   │  │& Reports │
│        │  │           │ │People,│ │ments   │ │Learning │  │(FastAPI) │
│        │  │           │ │Sched, │ │        │ │ ...     │  │          │
│        │  │           │ │Attend)│ │        │ │         │  │          │
└───┬────┘  └─────┬─────┘ └───┬───┘ └───┬────┘ └────┬────┘  └────┬─────┘
    │             │           │         │           │            │
    └─────────────┴─────┬─────┴─────────┴───────────┴────────────┘
                        │ publish / consume domain events
                ┌───────▼──────────────────────────┐
                │  Message Broker (RabbitMQ)       │
                └───┬───────────┬──────────┬───────┘
                    ▼           ▼          ▼
            ┌────────────┐ ┌─────────┐ ┌─────────┐   ┌───────────┐
            │Notification│ │ Audit   │ │ Search  │   │ AI Service│
            │ workers    │ │ service │ │ indexer │   │ (FastAPI) │
            │SMS/Email/  │ │         │ │         │   │           │
            │Push/WA     │ │         │ │         │   │           │
            └─────┬──────┘ └────┬────┘ └────┬────┘   └─────┬─────┘
                  ▼             ▼           ▼              ▼
            SMS gateway    Audit store   OpenSearch   LLM API + pgvector

Data layer:  PostgreSQL (one schema/DB per service, RLS by tenant_id)
             Redis (cache, sessions, rate limit, locks)
             S3-compatible object store (files, receipts, video)
External:    bKash · Nagad · Rocket · SSLCommerz · SMS aggregator · FCM · SMTP · WhatsApp API
```

---

## 4. How Services Are Connected

### 4.1 Communication styles

| Style | Used for | Tech |
|---|---|---|
| **Sync REST** (client → gateway → service) | All user-facing requests | HTTP/JSON + OpenAPI |
| **Sync service-to-service** | Needs an answer now (e.g. Billing asks People "is this enrollment active?") | gRPC (preferred) or internal REST; keep calls shallow, with timeouts + circuit breakers |
| **Async events** | Side effects, cross-domain reactions, notifications, audit, read-model updates | RabbitMQ topic exchanges |
| **Scheduled jobs** | Invoice generation, late fees, reminders, backups | BullMQ (Redis) or Temporal for complex workflows |
| **Realtime** | Chat, live notices, forum | WebSocket (Socket.IO) via Communication service, Redis adapter |

**Rule:** a service never reads another service's database. It either calls its API or keeps a local copy built from events.

### 4.2 Key event flows

```
Enrollment approved (People)
   └─► event: enrollment.approved
         ├─► Billing: create fee assignment + first invoice
         ├─► Communication: send enrollment confirmation (student + guardian)
         ├─► Scheduling: add student to batch roster
         ├─► Analytics: update enrollment read model
         └─► Audit: record

Payment received (Billing)
   └─► event: payment.completed
         ├─► Communication: SMS receipt
         ├─► Analytics: update revenue models
         ├─► Accounting: post income voucher (P3)
         └─► Audit

Student marked absent (Attendance)
   └─► event: attendance.absent
         ├─► Communication: notify guardian (per tenant config)
         └─► Analytics: low-attendance rule evaluation → alert

Class cancelled / rescheduled (Scheduling)
   └─► event: session.cancelled
         └─► Communication: notify batch students + guardians
```

### 4.3 Distributed-transaction approach

- **No 2-phase commit.** Use **Saga (choreography)** for simple flows (above), **orchestration** (Temporal or a saga table) for multi-step money flows like refunds.
- **Transactional Outbox** pattern: write event to an `outbox` table in the same DB transaction as the state change; a relay publishes to RabbitMQ. Guarantees no lost events.
- **Idempotent consumers** (dedupe by event id) because delivery is at-least-once.

### 4.4 Tenant context propagation

1. Gateway validates JWT; token carries `tenant_id`, `user_id`, `roles`, `branch_scope`.
2. Gateway forwards `X-Tenant-Id` / signed internal token to services.
3. Each service sets `SET app.tenant_id = ...` per DB session; **Postgres RLS** enforces isolation.
4. Events carry `tenant_id` in the envelope; consumers re-apply the context.

### 4.5 Module dependency (who depends on whom)

```
Identity ◄── (all services validate tokens/permissions)
Tenant&Config ◄── (all services read settings/entitlements)
Academic ◄── People ◄── Scheduling/Attendance ◄── Assessment, Learning
                │                │
                └──► Billing ◄───┘      (Billing consumes enrollment events)
Billing ──► Accounting (P3) ──► Analytics
Everything ──events──► Communication, Audit, Analytics
Subscription ──entitlements──► Tenant&Config ──► Gateway (feature gating)
```

---

## 5. Framework & Technology Choices

### 5.1 Decision table

| Concern | Choice | Why feasible / alternatives |
|---|---|---|
| **Primary backend** | **NestJS (TypeScript)** | Opinionated modular structure maps well to services; built-in microservice transports (RabbitMQ, gRPC), guards for RBAC, OpenAPI generation; one language shared with Next.js frontend → smaller team can do full-stack; huge hiring pool. *Alternatives:* Laravel (fastest CRUD, big BD talent pool, but weaker for event-driven/microservices), Spring Boot (robust, heavier, slower to iterate), Go (fast, but slower for CRUD-heavy domains). |
| **AI / Analytics** | **FastAPI (Python)** | Python ecosystem for LLM, embeddings, pandas; async; auto OpenAPI. |
| **High-throughput edge (optional)** | **Go (Fiber/Gin)** | Only if QR attendance scan or notification dispatch becomes a measured bottleneck. Not needed at start. |
| **API gateway** | **Kong** (or **Traefik** for simpler ops; **APISIX** alternative) | Rate limiting, JWT plugins, observability. Plus a thin **NestJS BFF** to aggregate dashboard calls. |
| **AuthN** | **Custom Identity service** (NestJS + Passport, JWT access + rotating refresh tokens, argon2id) | Tenant-aware RBAC is custom anyway. *Keycloak* is an option if you want OIDC/SSO/2FA out of the box but adds ops weight and customization pain with per-tenant custom roles. |
| **Database** | **PostgreSQL 16** (+ **pgvector** for AI) | RLS for tenancy, exclusion constraints for scheduling conflicts, JSONB for configurable rules, mature. ORM: **Prisma** or **TypeORM/Drizzle** (Drizzle/Prisma give better typing; Prisma RLS needs per-request client config). |
| **Cache / locks / rate-limit** | **Redis** | Sessions, permission cache, BullMQ queues, Socket.IO adapter. |
| **Message broker** | **RabbitMQ** | Easier than Kafka for this scale, routing keys fit tenant/domain events, DLQs and retries are straightforward. Move to **Kafka/Redpanda** only for large analytics streaming (P4+). **NATS JetStream** is a lighter alternative. |
| **Workflows** | **BullMQ** for jobs; **Temporal** only if refund/saga complexity warrants | Keep ops simple initially. |
| **Search** | **Meilisearch** (simple, good typo-tolerance) or OpenSearch (heavier, Bangla analyzers are limited either way) | Student/teacher/material/forum search. |
| **Analytics store** | Postgres materialized views / read replica → **ClickHouse** later | Don't add ClickHouse until dashboards are slow. |
| **Object storage / media** | **S3 / R2 / MinIO**; video via **Cloudflare Stream / Mux / Bunny** | Avoid building video transcoding. |
| **PDF / receipts (Bangla)** | **Puppeteer/Playwright headless Chromium** with Noto Sans Bengali | Reliable Bangla shaping; avoid wkhtmltopdf / pdfkit for Bangla. |
| **Web frontend** | **Next.js (React) + TypeScript + Tailwind + shadcn/ui + TanStack Query + next-intl** | SSR for public pages (SEO for coaching profiles), PWA for student experience. |
| **Mobile** | **Flutter** (best Bangla text/perf, one codebase) or **React Native** if team is JS-only | Student/Teacher/Guardian apps; offline attendance queue. |
| **API contracts** | **OpenAPI** (REST) + **Protobuf** (internal gRPC) + **AsyncAPI**/JSON schema for events | Contract tests via Pact. |
| **Monorepo** | **Nx or Turborepo** + pnpm | Shared libs (auth guards, event schemas, tenancy middleware), one CI. |
| **Containers / orchestration** | **Docker** + **Kubernetes** (EKS/GKE) at scale; **ECS Fargate / single VM Compose** for early stage | Don't start with K8s if team is small. |
| **IaC / CI-CD** | **Terraform**, **GitHub Actions**, **ArgoCD** (when on K8s) | |
| **Observability** | **OpenTelemetry → Grafana stack (Prometheus, Loki, Tempo)** + **Sentry** | Trace IDs propagated across HTTP + events. |
| **Service mesh** | **None initially** | mTLS via cluster/networking later; mesh adds complexity. |
| **Integrations** | SMS: aggregator (e.g. SSL Wireless / BulkSMSBD / Infobip); Payments: SSLCommerz + direct bKash/Nagad APIs; Push: FCM; WhatsApp: Cloud API | Wrap each behind an adapter interface so providers are swappable per tenant. |

### 5.2 Shared libraries (internal packages)

- `@sc/auth` — JWT guard, permission decorators (`@RequirePermission('fees.invoice.create')`)
- `@sc/tenancy` — tenant context, RLS session setter, Prisma/Drizzle extension
- `@sc/events` — typed event schemas, outbox + publisher, idempotent consumer base
- `@sc/common` — pagination, error format (RFC 7807), validation, i18n helpers, BD phone validator
- `@sc/testing` — Testcontainers helpers, tenant-isolation test harness

---

## 6. Phased Deployment Path (Recommended)

| Stage | Deployables | Notes |
|---|---|---|
| **Phase 1 (MVP)** | 1. Gateway · 2. **Core** (Identity, Tenant, Academic, People, Scheduling, Attendance as internal NestJS modules, shared DB with separate schemas) · 3. **Billing & Payments** · 4. **Notification worker** (+ Audit consumer inside it or Core) | 4 deployables, 1 Postgres cluster (schema-per-domain), Redis, RabbitMQ. Event bus + outbox in place from day 1 even between modules. |
| **Phase 2** | + Assessment, + Learning, + File & Media, + Communication (messaging/feedback), Guardian portal as BFF routes | Extract Identity if auth load or security isolation needs it. |
| **Phase 3** | + Forum/Realtime, + Accounting, + Analytics service (FastAPI), split Scheduling/Attendance out of Core | Split driven by measured scale/team ownership, not by calendar. |
| **Phase 4** | + Subscription, + Growth/Public, + AI service, optional ClickHouse/Kafka | |

### Extraction criteria (split a module into a service when ≥2 are true)
1. Needs independent scaling (e.g. attendance bursts at class start).
2. Different tech needed (e.g. Python for AI).
3. Different team owns it and deploy conflicts hurt.
4. Stricter security isolation required (Billing).
5. Different failure tolerance (Notifications must not block enrollment).

---

## 7. Cross-Cutting Concerns

| Concern | Approach |
|---|---|
| **Multi-tenancy** | Shared DB, `tenant_id` on every table, Postgres RLS, composite indexes `(tenant_id, …)`. Optional dedicated DB for Enterprise tenants (service reads connection from tenant config). |
| **AuthZ** | Permission check at gateway (coarse) and service (fine, with scope: branch/batch/own). Permission list cached in Redis, invalidated by events. |
| **Config/rules** | Tenant Config service exposes versioned settings; services cache with event-driven invalidation. Fee/enrollment rules stored as JSON validated by schema. |
| **Entitlements** | Subscription → Tenant Config → Gateway enforces module availability and limits (students/teachers/storage/SMS). |
| **Versioning** | `/v1/…` URL versioning; events versioned with `type` + `version`; backward-compatible changes only (expand/contract). |
| **Resilience** | Timeouts, retries with jitter, circuit breakers, DLQs, bulkheads; graceful degradation (notification outage never blocks core flows). |
| **Security** | argon2id, short-lived JWT (10–15 min) + rotating refresh, 2FA (TOTP/SMS), per-IP + per-tenant rate limits, secrets manager, field-level encryption for sensitive PII/payment refs, signed webhooks, WAF. |
| **Audit** | All sensitive mutations emit audit events (who, tenant, what, before/after, IP/device) → immutable store. |
| **Backups/DR** | PITR Postgres, daily snapshots, cross-region copies, quarterly restore drill; RPO ≤ 15 min, RTO ≤ 2 h targets. |
| **Data privacy** | Guardian consent, data export, retention policy, minors' data minimization. |

---

## 8. Deployment Topology

```
                  Cloudflare (DNS, CDN, WAF)
                           │
                 Load Balancer / Ingress
                           │
        ┌──────────────────┴──────────────────┐
        │         Kubernetes / ECS cluster     │
        │  gateway · core · billing · notif    │
        │  (+ later services), HPA autoscale   │
        └───────┬───────────┬──────────┬───────┘
                │           │          │
        Managed Postgres  Redis    RabbitMQ (managed / CloudAMQP)
        (primary+replica)
                │
        S3 object storage  ·  Meilisearch  ·  Observability stack
```

- Environments: dev → staging → prod; ephemeral preview envs per PR (optional).
- Blue/green or rolling deploys; DB migrations automated in CI with expand/contract.
- Cost-aware start: single small cluster or 2–3 VMs with Compose + managed DB is acceptable for pilot.

---

## 9. Summary Table — "How many services, what framework?"

| Stage | # Deployables | Backend frameworks | Messaging | Data |
|---|---|---|---|---|
| MVP (P1) | **4** (Gateway, Core, Billing, Notifications) | NestJS ×3, Kong | RabbitMQ | Postgres, Redis |
| P2 | ~7–8 | NestJS | RabbitMQ | + S3, Meilisearch |
| P3 | ~10–12 | NestJS + FastAPI (analytics) | RabbitMQ | + read replicas / ClickHouse (optional) |
| P4 (mature) | **~14–17** | NestJS + FastAPI (AI, analytics), Go only if needed | RabbitMQ (+Kafka optional) | + pgvector |

**Bottom line:** NestJS as the default for nearly everything (one language, one skillset, built-in microservice support), FastAPI where Python's ecosystem is the point (AI/analytics), Kong at the edge, RabbitMQ for events, Postgres with RLS for tenancy. Start with 4 deployables and split by measured need.

---

## 10. Next Steps

**Decisions applied:** local-first via Docker Compose (Postgres, Redis, RabbitMQ, MinIO as S3 stand-in, Meilisearch, Mailpit for email, Kong or Traefik); K8s/Terraform deferred until hosting is chosen. Web only (Next.js), no Flutter for now. Payments: SSLCommerz adapter first (IPN webhook + server-side validation API), with a `PaymentGateway` interface for future bKash/Nagad direct. Note SSLCommerz IPN needs a public URL, so use a tunnel (e.g. Cloudflare Tunnel/ngrok) when testing locally against their sandbox.

1. Stack confirmed as the recommended default (NestJS + Next.js).
2. Phase 0: monorepo skeleton, shared libs (`@sc/tenancy`, `@sc/events`, `@sc/auth`), CI/CD, local Compose stack.
3. Produce ER diagram + schema + OpenAPI for MVP modules.
4. Build Identity + Tenant first (everything depends on them), then Academic → People → Scheduling/Attendance → Billing.

---

## 11. Revision (2026-11-04): Auth Service split out + admin panels

- **Auth is now its own Phase 1 service (S5)**, not a module inside Core. Reason: everything depends on it, it is the most security-sensitive component, and guardian-to-student access checks live there. Phase 1 backend deployables are therefore **5**: Gateway, Auth, Core, Billing & Payments, Notification/Audit Worker.
- Services other than Auth verify JWTs locally (public keys via JWKS) and read roles/scopes/`linked_student_ids` from claims, so Auth is not on the hot path of every request.
- Frontends are three separate Next.js apps: **Client Admin Panel** (center staff), **User Portal** (teacher/student/guardian), **Platform Admin Panel** (our staff).
- Full feature-to-service mapping: `03-PHASE1-FEATURES-AND-SERVICES.md`.

---

## 12. Revision (2026-11-04): fully independent services — supersedes shared-library / shared-infra statements above

Decision: **every service is independent** — separate folder, own dependencies and lockfile, own database, own Redis, own logs, own Docker Compose/Dockerfile. There are **no shared libraries/packages** (the earlier `@sc/*` packages, monorepo workspaces, one shared Postgres and RabbitMQ are removed).

| Topic | Before | Now |
|---|---|---|
| Code reuse | `@sc/common/tenancy/events/auth` packages | Each service holds its own copy in `src/lib` (generated once by `scaffold/create-service.mjs`, then owned and free to diverge) |
| Database | one Postgres, schema per service | **one Postgres per service** (own container/port, own non-superuser role) — `{{schema}}` is simply `public` |
| Redis | shared | one Redis per service (cache, sessions, rate limits) |
| Service → service (query) | direct calls / gRPC | **Internal HTTP API** `/internal/*`, HMAC-signed (`x-internal-caller/ts/sig`), 5-min replay window, per-caller secrets (`INTERNAL_KEYS`), timeouts, GET retries (`InternalClient`) |
| Service → service (events) | RabbitMQ topic exchange | **Signed HTTP delivery from the producer's own outbox** to each subscriber's `POST /internal/events` (`EVENT_SUBSCRIPTIONS`); at-least-once, exponential backoff, `dead` status after max attempts, receiver de-duplicates by `event_id` |
| Broker | RabbitMQ | none (can be introduced later behind the same outbox if volume demands) |

Consequences to accept:
- **Duplication of plumbing code** across services (logging, tenancy, auth verify, signing). Fixes must be applied in each service. Mitigation: keep `scaffold/lib` as the reference and a short checklist when changing it.
- **Auth service** issues JWTs; others verify via its JWKS/public key (no runtime dependency on shared code).
- **Projections** (e.g. billing's student copy, auth's guardian links) are built from delivered events or fetched through internal APIs — never by reading another service's DB.
- **Event ordering** is per-producer best effort; handlers must be idempotent and tolerant of out-of-order arrival (use `occurred_at`/version checks).
- Port map: gateway 4100 · auth 4101 · core 4102 · billing 4103 · notify 4104; DB ports 5441–5444; Redis ports 6390–6394.

- **Frontends (revised):** two separate projects — `frontends/admin-panel` (:3100) and `frontends/web-app` (:3200) — each independent like a service, both calling only the API gateway.
