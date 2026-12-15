# M1-06 — File Upload: Logo & Banner (task 1.10)

> **Update (M1-10):** file storage is now **Cloudinary by default** (signed browser upload, server-checked); the S3/MinIO code below is kept as an optional alternative (`FILE_STORAGE=s3`, `docker compose --profile s3`). The upload API response shape changed (`upload` now carries `method`, `url`, and `headers` *or* `fields`) — see `docs/api/` and M1-10.

Service: **Core** (`src/files/*`, migration `0002_files.sql`). Storage: **MinIO** (S3-compatible), added to Core's own `docker-compose.yml`.

## How it works (3 steps, bytes never pass through the API)
1. `POST /files/uploads` `{purpose, content_type, size_bytes}` → validates (PNG/JPEG/WebP; logo ≤ 2 MB, banner ≤ 5 MB), stores a `pending` row, returns a **signed PUT link** (10 min).
2. The browser `PUT`s the file straight to storage with the returned headers.
3. `POST /files/:id/complete` → Core asks storage for the object (`HEAD`), checks size + type match the declaration (otherwise refuses and deletes it), marks it `ready`, sets `tenants.logo_file_id` / `banner_file_id`, and deletes the file it replaces.
Viewing: `GET /tenant` now includes `logo_url` / `banner_url` (signed GET links, 15 min); `GET /files/:id` gives a fresh link; `DELETE /files/:id` removes the file and clears the profile.

## Design notes
- Object key `<tenant_id>/<purpose>/<file_id>.<ext>`; `files` table has Row-Level Security like every other table (another center gets 404).
- Permissions reuse `tenant.profile.read` / `tenant.profile.update` — no new permissions.
- **No AWS SDK:** `src/files/s3.ts` is a small SigV4 signer (presigned URLs + header-signed HEAD/DELETE/bucket create). Its presigned-URL output is checked against the **AWS documentation test vector**.
- `FileStorage` is an interface (`FILE_STORAGE`), so tests use an in-memory fake; `S3Storage.fromEnv()` is the real one. The bucket is created at startup (a warning, not a crash, if storage is down).
- Two addresses: `S3_ENDPOINT` (service → storage, e.g. `http://minio:9000`) and `S3_PUBLIC_ENDPOINT` (inside links the browser uses, `http://localhost:9002`). Console: `http://localhost:9003` (minioadmin/minioadmin, dev only).
- Gateway needed no change (unknown prefixes already go to Core).
- Files module is Core-local for P1; the planned standalone File & Media service (P2) can take it over.

## Tests
`core/test/files.test.ts` (8): upload→complete→profile links, complete-too-early 409, type/size/purpose rules, size-mismatch refused + object removed, replace + delete, permissions + cross-center isolation, SigV4 AWS test vector + URL shape. Core total **80 passing**.

## API docs & features
`docs/api/endpoints.mjs` updated (4 file endpoints + new profile fields) and `node scripts/gen-api-docs.mjs` re-run; `docs/FEATURES.md` has the new 🔌 "Logo & banner" line.

## Update (M1-09): storage is optional + verified further
Storage is no longer a start-up dependency: the bucket is created on first use and any storage failure is a clean `503 STORAGE_UNAVAILABLE`. The live API's signed PUT/GET links were compared with botocore (AWS's reference signer): identical. The browser upload flow was run end-to-end against an S3-compatible stand-in (`scripts/e2e/`). **Real MinIO is still the one unverified piece.**

## Not verified here (original note)
The MinIO image could not be pulled in this environment (Docker Hub / quay.io refused), so the flow was **not** run against a real MinIO — only against the fake storage and the AWS signing vector. First thing to do when `docker compose up -d minio` works: run the three steps with curl (see `docs/api/API.md`) and confirm a signed PUT and GET succeed.

## Not yet
Screens (task 1.12 will use these endpoints), image resizing/thumbnails and virus scan (P2 File & Media).
